/**
 * Echo — клиентская часть музыкального сервиса.
 *
 * Одностраничное приложение без сборки и фреймворков:
 *   S  — состояние приложения;
 *   V  — экраны: функции, которые возвращают HTML-строку для <main>;
 *   A  — действия: вызываются по атрибуту data-a у элемента, по которому щёлкнули;
 *   FORMS — обработчики форм по атрибуту data-f;
 *   t() — перевод интерфейса (русский — основной язык, украинский — в lang-uk.js).
 * После любого изменения состояния экран перерисовывается целиком (render),
 * а плеер обновляется точечно (ui, tickUi).
 *
 * Сервер API по умолчанию — тот же, что отдал страницу (см. defaultApiOrigin);
 * другой адрес можно задать через window.ECHO_API до подключения скрипта.
 *
 * Объекты каталога хранятся с короткими полями — они тысячами попадают в разметку:
 *   трек         { id, t: название, al: альбом, ar: исполнитель, an: подпись исполнителя,
 *                  ft: приглашённые [{ id: исполнитель каталога, n: имя }],
 *                  d: длительность (с), g: жанр, pc: прослушивания, url, au, lb, ps, mk,
 *                  pos: место в альбоме (0 — не задано) }
 *   альбом       { id, n: название, ar, d: дата выхода, y: год, img, c: [цвет, тёмный], raw: цвет из базы,
 *                  cc: свой цвет от модератора ("#rrggbb" или "") }
 *   исполнитель  { id, n: имя, img: аватар, pic: картинка для показа (аватар или обложка последнего релиза),
 *                  desc, links, ml: слушателей за месяц, wk: прослушиваний за неделю, c }
 *   плейлист     { id, n, ds: описание, o: владелец, uid, tr: [id треков], img, ca: создан,
 *                  h: скрыт, priv: приватный, hrs/hat: причина и время скрытия,
 *                  req/reqAt: заявка на разблокировку, rply: ответ модератора }
 *
 * Оглавление (раздел находится поиском по своему названию — оно стоит в шапке из «=====»):
 *   Основа      Язык интерфейса · Сервер API · Утилиты · Цвета обложек · Акцентные цвета интерфейса
 *   Данные      Состояние · История прослушиваний · Запросы к API · Ответы API → объекты клиента ·
 *               Загрузка данных и сессия · Персональные подборки · Навигация · Выборки из каталога
 *   Плеер       Слои поверх страницы · Плеер · Очередь · Учёт прослушиваний · Интерфейс плеера
 *   Экраны      Шаблоны · Главная · Жанры · Панель модератора: строки списков · Комбобокс ·
 *               Похожие исполнители · Страница жанра · Страница пользователя · Экраны ·
 *               Панель модератора: статистика сайта · Медиатека · Поиск · «Сейчас играет» ·
 *               Полноэкранный плеер · Отрисовка страницы · «Не рекомендовать» · Модальные окна ·
 *               Персональное приветствие
 *   Действия    Переходы и общие операции · Действия A · Лайки · Меню трека · Формы FORMS
 *   События     События страницы · Громкость · Очередь — отдельная вкладка · Горячие клавиши ·
 *               Полноэкранный режим · Игла проигрывателя · Картинка на весь экран ·
 *               Вращение пластинки · Выбор файла · Проверка аудиофайлов · Запуск
 */
"use strict";


/* ==========================================================================
   Язык интерфейса
   Ключ перевода — сам русский текст: так код читается без словаря, а русская
   версия не требует никакого перевода. Словарь украинского — LANG_UK в lang-uk.js.

   Правила для кода:
   • t() вызывается в момент показа, а не при загрузке скрипта: язык можно сменить
     на лету, и всё, что перерисуется, будет уже на новом языке. Поэтому таблицы
     с подписями (HOTKEYS, FEEDBACK, LIKES…) хранят ключи, а t() — в месте вывода;
   • предложение с подстановками переводится целиком: t("Трек {name} будет удалён",
     { name }) — в другом языке порядок слов может быть другим;
   • тексты сервера приходят по-русски и переводятся при показе — tMsg().
   ========================================================================== */

const LANGS = ["ru", "uk"];

/** Текущий язык: выбор пользователя из localStorage, по умолчанию — русский. */
let LANG = (() => {
  try {
    const saved = localStorage.getItem("echo.lang");
    return LANGS.includes(saved) ? saved : "ru";
  } catch { return "ru"; }
})();

/** Словарь текущего языка; для русского — пустой (ключ и есть текст). */
const dict = () => (LANG == "uk" && typeof LANG_UK == "object" ? LANG_UK : null);

/** Локаль для дат и чисел. */
const locale = () => (LANG == "uk" ? "uk-UA" : "ru-RU");

/** Подстановка {name} → vars.name; неизвестные метки остаются как есть. */
const fillVars = (s, vars) => vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;

/**
 * Перевод строки интерфейса. Нет перевода — возвращается русский оригинал
 * (а в консоль один раз пишется предупреждение: так пропуски видны сразу).
 */
function t(s, vars) {
  const d = dict();
  if (d) {
    const tr = d.strings[s];
    if (tr != null) s = tr;
    else warnMissing(s);
  }
  return fillVars(s, vars);
}

const missingKeys = new Set();
function warnMissing(s) {
  if (missingKeys.has(s) || !/[а-яё]/i.test(s)) return;
  missingKeys.add(s);
  console.warn("[i18n] нет перевода:", s);
}

/**
 * Перевод сообщения, которое могло прийти с сервера (или уже переведено на клиенте):
 *   1) точное совпадение со словарём;
 *   2) то же с числами, заменёнными на {n}: «Осталось попыток: 3» → «…: {n}»;
 *   3) особые шаблоны словаря (блокировка аккаунта, «код отправлен на …»).
 * Незнакомый текст возвращается без изменений.
 */
function tMsg(msg) {
  const d = dict();
  if (!d || typeof msg != "string") return msg;
  if (d.strings[msg] != null) return d.strings[msg];

  const nums = [];
  const key = msg.replace(/\d+/g, n => (nums.push(n), "{n}"));
  if (nums.length && d.strings[key] != null) {
    let i = 0;
    return d.strings[key].replace(/\{n\}/g, () => nums[i++]);
  }
  for (const { re, tr } of d.patterns) {
    const m = msg.match(re);
    if (m) return tr(...m.slice(1));
  }
  return msg;
}

/*
 * Статичная разметка index.html (плеер внизу, шапка, окно полноэкранного режима)
 * не перерисовывается — её подписи переводятся здесь. Исходные русские тексты
 * запоминаются при первом вызове, поэтому язык можно переключать туда и обратно.
 */
const STATIC_ATTRS = ["title", "aria-label"];
const staticTexts = [];
const STATIC_TITLE = document.title;

function localizeStatic() {
  if (!staticTexts.length) {
    $$("body [title], body [aria-label]").forEach(el => STATIC_ATTRS.forEach(attr => {
      const value = el.getAttribute(attr);
      if (value && /[а-яё]/i.test(value)) staticTexts.push([el, attr, value]);
    }));
  }
  staticTexts.forEach(([el, attr, value]) => el.setAttribute(attr, t(value)));
  document.documentElement.lang = LANG;
  document.title = t(STATIC_TITLE);   // пока ничего не играет; иначе заголовок ставит ui()
}


/* ==========================================================================
   Сервер API
   ========================================================================== */

/**
 * Адрес сервера API. По умолчанию — тот же сервер, что отдал страницу: так сайт работает
 * и на localhost, и на своём домене по HTTPS. Страница, открытая как файл или с Live Server
 * (порты 5500–5510), обращается к серверу разработки http://localhost:5222.
 * Другой адрес можно задать через window.ECHO_API до подключения скрипта.
 */
function defaultApiOrigin() {
  const { protocol, hostname, port, origin } = location;
  const liveServer = /^(localhost|127\.0\.0\.1)$/.test(hostname) && +port >= 5500 && +port <= 5510;
  return protocol == "file:" || liveServer ? "http://localhost:5222" : origin;
}

const API_ORIGIN = String(window.ECHO_API || defaultApiOrigin()).replace(/\/+$/, "");
const API = API_ORIGIN + "/api";


/* ==========================================================================
   Утилиты
   ========================================================================== */

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Телефон: узкий экран (та же граница, что @media (max-width: 640px) в styles.css). */
const isPhone = () => matchMedia("(max-width: 640px)").matches;

/** Сенсорный экран без мыши: наведения нет, экранная клавиатура не должна открываться сама. */
const isTouch = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
const pad2 = n => String(n).padStart(2, "0");

/** Секунды → «м:сс». */
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(+sec || 0));
  return Math.floor(sec / 60) + ":" + pad2(sec % 60);
}

const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
/** Экранирование для текста и значений атрибутов в HTML. */
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ESC_MAP[c]);

/** Иконка из SVG-спрайта в index.html. */
const icon = id => `<svg><use href="#${id}"/></svg>`;

/**
 * Форма слова для числа: plural(3, "трек", "трека", "треков") → «трека».
 * Правила русского и украинского здесь совпадают (1 трек / 3 треки / 5 треків),
 * поэтому формы просто переводятся через t() у вызывающего кода.
 */
function plural(n, one, few, many) {
  n = Math.abs(n) % 100;
  const d = n % 10;
  if (n > 10 && n < 20) return many;
  if (d > 1 && d < 5) return few;
  return d == 1 ? one : many;
}

const nTracks = n => n + " " + plural(n, t("трек"), t("трека"), t("треков"));
const nArtists = n => n + " " + plural(n, t("исполнитель"), t("исполнителя"), t("исполнителей"));
const nPlaylists = n => n + " " + plural(n, t("плейлист"), t("плейлиста"), t("плейлистов"));

/** Длительность списка: «42 мин», «1 ч 5 мин». */
function fmtLong(sec) {
  const min = Math.round((+sec || 0) / 60), h = Math.floor(min / 60);
  return h ? `${h} ${t("ч")} ${min % 60} ${t("мин")}` : `${min} ${t("мин")}`;
}
const fmtPlays = n => n + " " + plural(n, t("прослушивание"), t("прослушивания"), t("прослушиваний"));

/** 1 234 567 → «1,2 млн»; меньшие числа — с разделителями разрядов. */
const fmtNum = n => n >= 1e6
  ? (Math.round(n / 1e5) / 10).toString().replace(".", ",") + t(" млн")
  : new Intl.NumberFormat(locale()).format(n);

const fmtListeners = n =>
  (n >= 1e6 ? fmtNum(n) : String(n)) + " " + plural(n, t("слушатель"), t("слушателя"), t("слушателей")) + t(" в месяц");

const yearOf = date => {
  const y = new Date(date).getFullYear();
  return isFinite(y) ? y : "";
};

/** Время из базы ("yyyy-MM-dd HH:mm:ss", UTC) → Date или null. */
function parseDbTime(s) {
  const d = new Date(String(s || "").replace(" ", "T") + "Z");
  return isNaN(+d) ? null : d;
}

/** «дд.мм.гггг чч:мм» в местном времени. */
function fmtDateTime(s) {
  const d = parseDbTime(s);
  return d ? `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : "";
}

const fmtDate = s => fmtDateTime(s).slice(0, 10);

/** Бессрочная блокировка хранится в базе как 9999-12-31. */
const isForever = s => /^9999/.test(s || "");

/** Текущее местное время в формате <input type="datetime-local">. */
const localInputNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Номер текущих суток: раскладки «случайных» элементов меняются раз в день. */
const dayNumber = () => Math.floor(Date.now() / 864e5);

/** Сравнение имён без учёта регистра и разницы «е/ё». */
const normText = s => String(s || "").toLowerCase().replace(/ё/g, "е");

/**
 * Текст для поиска: без регистра и «ё», знаки препинания — пробелы. Так «стой стреляют» находит
 * «стой!стреляют», а «серега» — «Серёга».
 */
const searchText = s => normText(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Слова запроса: искомое должно содержать каждое, в любом порядке. */
const searchTokens = query => searchText(query).split(" ").filter(Boolean);

/** Все слова запроса есть в тексте полей (вместе взятых). Пустой запрос подходит всему. */
function matchesQuery(query, ...fields) {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const text = searchText(fields.join(" "));
  return tokens.every(token => text.includes(token));
}

/** Относительные пути файлов (/covers/…, /avatars/…) отдаёт сервер API. */
const absUrl = u => !u ? "" : /^(https?:|data:|blob:)/i.test(u) ? u : u.startsWith("/") ? API_ORIGIN + u : u;

/** url('…') для CSS: кавычки и переводы строк кодируются, чтобы не сломать атрибут style. */
const cssUrl = u =>
  "url('" + absUrl(u).replace(/['\\\n\r]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")) + "')";

const styleAttr = css => ` style="${esc(css)}"`;

/** Ссылка на картинку в Cloudinary без заданного преобразования: после /upload/ сразу версия или имя файла. */
const CLOUD_IMAGE = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?![a-z]{1,3}_[^/]*\/)/i;

/**
 * Картинка нужного размера (px — по большей стороне, уже с запасом под чёткие экраны). Cloudinary уменьшает
 * её прямо по ссылке и отдаёт в лёгком формате: миниатюра в списке весит килобайты, а не мегабайты
 * оригинала, и браузеру не приходится распаковывать десятки огромных картинок. Из-за этого длинные
 * списки с обложками (панель модератора, поиск) появлялись рывками. Другие ссылки — как есть.
 */
const sized = (url, px) => {
  const abs = absUrl(url);
  return CLOUD_IMAGE.test(abs) ? abs.replace(CLOUD_IMAGE, `$1c_limit,w_${px},h_${px},q_auto,f_auto/`) : url;
};

/** 32-битный хеш FNV-1a: стабильные «случайные» значения из строки. */
function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Генератор mulberry32: одно и то же зерно даёт ту же последовательность чисел в [0, 1). */
function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let z = seed;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

/** Копия массива в случайном порядке (тасование Фишера — Йетса). */
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.random() * (i + 1) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Вызывает fn для каждого элемента, не больше limit одновременно. */
async function runPool(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

/** Перезапускает CSS-анимацию, привязанную к классу. */
function restartAnimation(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}


/* ==========================================================================
   Цвета обложек
   Готовой палитры нет: цвет альбома, исполнителя и плейлиста — преобладающий
   оттенок его картинки, а без картинки — цвет, производный от названия.
   Цвет хранится парой [основной, тёмный]: из неё строятся градиенты и
   подсветка страницы (CSS-переменные --a и --b).
   ========================================================================== */

const HEX_RE = /^#[0-9a-f]{6}$/i;
const NEUTRAL_PAIR = ["#6a6f82", "#2b2e3b"];

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max == r ? (g - b) / d + (g < b ? 6 : 0) : max == g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

const hexToHsl = hex => rgbToHsl(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16));

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const channel = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, "0");
  return "#" + channel(0) + channel(8) + channel(4);
}

/** Пара из HSL: основной цвет в разумных пределах яркости, тёмный — чуть сдвинут по оттенку и вдвое темнее. */
function makePair(h, s, l) {
  s = s < .04 ? s : clamp(s, .1, .95);   // почти серый остаётся серым (например, #1A1A1A из базы)
  l = clamp(l, .14, .72);
  return [hslToHex(h, s, l), hslToHex(h - 14, clamp(s * .92, .1, .95), clamp(l * .5, .06, .3))];
}

/** Цвет по названию: 3600 оттенков, своя насыщенность и яркость — от мрачных до светлых. */
function pairFromName(key) {
  const h = fnv1a(String(key));
  return makePair((h % 3600) / 10, .34 + ((h >>> 11) % 44) / 100, .26 + ((h >>> 19) % 30) / 100);
}

/** Цвета старой фиксированной палитры, оставшиеся в базе у ранних альбомов: их игнорируем. */
const LEGACY_PALETTE = new Set([
  "#7aa2ff,#1b2a52", "#38c6e0,#0a4a6e", "#ffa94d,#a8431a", "#ff6f91,#6b1d3a",
  "#b08cff,#3d2a8f", "#43e97b,#0f6b5a", "#ffd200,#f7971e", "#f093fb,#f5576c"
]);

/** Цвет из поля Color в базе: пара "#rrggbb,#rrggbb" или один "#rrggbb". */
function parseStoredColor(str) {
  const raw = String(str || "").trim().toLowerCase().replace(/\s+/g, "");
  if (!raw || LEGACY_PALETTE.has(raw)) return null;
  const parts = raw.split(",");
  if (parts.length >= 2 && HEX_RE.test(parts[0]) && HEX_RE.test(parts[1])) return [parts[0], parts[1]];
  if (parts.length == 1 && HEX_RE.test(parts[0])) return makePair(...hexToHsl(parts[0]));
  return null;
}

/**
 * Преобладающий оттенок картинки по её RGBA-пикселям: пиксели раскладываются
 * по 12 секторам оттенка с весом по насыщенности. У серых и тёмных картинок
 * выраженного оттенка нет — для них берётся средний цвет.
 */
function pairFromPixels(px) {
  const weight = new Array(12).fill(0), sumR = weight.slice(), sumG = weight.slice(), sumB = weight.slice();
  let n = 0, totalR = 0, totalG = 0, totalB = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;   // прозрачные пиксели не считаем
    const r = px[i], g = px[i + 1], b = px[i + 2];
    n++;
    totalR += r; totalG += g; totalB += b;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < .16 || l < .07 || l > .95) continue;   // серые, почти чёрные и почти белые не голосуют за оттенок
    const k = Math.floor(h / 30) % 12, w = s * (.35 + .65 * (1 - Math.abs(2 * l - 1)));
    weight[k] += w;
    sumR[k] += r * w; sumG[k] += g * w; sumB[k] += b * w;
  }
  if (!n) return null;

  let top = 0;
  for (let k = 1; k < 12; k++) if (weight[k] > weight[top]) top = k;

  const avg = rgbToHsl(totalR / n, totalG / n, totalB / n), share = weight[top] / n;
  if (share < .05 || (avg[2] < .2 && share < .22)) return makePair(avg[0], Math.max(avg[1] * 1.1, .14), avg[2]);

  const [h, s, l] = rgbToHsl(sumR[top] / weight[top], sumG[top] / weight[top], sumB[top] / weight[top]);
  return makePair(h, clamp(s * 1.08, .3, .92), clamp(l, .2, .66));
}

/** Цвет картинки по адресу (через canvas 32×32). null — если картинку не прочитать: CORS, 404, таймаут. */
function pairFromImage(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let done = false;
    const finish = pair => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(pair);
    };
    const timer = setTimeout(() => finish(null), 7000);
    img.onload = () => {
      try {
        const size = 32, canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        finish(pairFromPixels(ctx.getImageData(0, 0, size, size).data));
      } catch {
        finish(null);   // сервер картинки не разрешил чтение пикселей (нет CORS-заголовка)
      }
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

/** Вычисленные цвета картинок (адрес → пара); хранятся в браузере между визитами. */
let colorCache = {};
try { colorCache = JSON.parse(localStorage.getItem("echo.cc") || "{}") || {}; } catch { }

/** Картинки, которые не удалось прочитать в этой сессии, — повторно не пробуем. */
const colorFailed = new Set();

function saveColorCache() {
  try {
    const keys = Object.keys(colorCache);
    if (keys.length > 600) keys.slice(0, keys.length - 600).forEach(k => delete colorCache[k]);   // храним 600 последних
    localStorage.setItem("echo.cc", JSON.stringify(colorCache));
  } catch { }
}

/** Цвет сущности: по картинке (если уже вычислен) → из базы → по названию. */
const coverPair = (img, stored, key) => (img && colorCache[absUrl(img)]) || parseStoredColor(stored) || pairFromName(key);

/** Цвет альбома: свой цвет, заданный модератором, важнее подобранного по обложке. */
const albumPair = a => parseStoredColor(a.cc) || coverPair(a.img, a.raw, "al" + a.id + a.n);

/** Цвет плейлиста: своя обложка, иначе цвет верхнего трека. */
function playlistPair(p) {
  if (p.img) return coverPair(p.img, "", "pl" + p.id + p.n);
  return p.tr && p.tr[0] ? trackPair(p.tr[0]) : pairFromName("pl" + p.id + p.n);
}

/** Досчитывает цвета ещё не обработанных картинок. true — если появились новые. */
async function primeColors() {
  const urls = new Set();
  [AL, AR, PL].forEach(list => list.forEach(x => { if (x.img) urls.add(absUrl(x.img)); }));
  const todo = [...urls].filter(url => !colorCache[url] && !colorFailed.has(url));
  if (!todo.length) return false;

  let changed = false;
  await runPool(todo, 4, async url => {
    const pair = await pairFromImage(url);
    if (pair) {
      colorCache[url] = pair;
      changed = true;
    } else colorFailed.add(url);
  });
  if (changed) saveColorCache();
  return changed;
}

function recolor() {
  AL.forEach(a => { a.c = albumPair(a); });
  refreshArtistPics();
}

/**
 * Картинка исполнителя на сайте: его аватар, а если аватара нет — обложка последнего релиза с его
 * участием (свой альбом или альбом трека, где он приглашён). Так у исполнителя, который есть на сайте
 * только по фитам, тоже есть лицо. Цвет исполнителя берётся с этой же картинки.
 */
function refreshArtistPics() {
  const latest = new Map();   // исполнитель → альбом с самым свежим релизом
  const note = (artistId, al) => {
    if (!al || !al.img) return;
    const cur = latest.get(artistId);
    if (!cur || (al.d || "") > (cur.d || "") || ((al.d || "") == (cur.d || "") && al.id > cur.id)) latest.set(artistId, al);
  };
  AL.forEach(al => note(al.ar, al));
  T.forEach(x => featsOf(x).forEach(f => note(f.id, album(x.al))));
  AR.forEach(a => {
    a.pic = a.img || (latest.get(a.id) || {}).img || "";
    a.c = coverPair(a.pic, "", "ar" + a.id + a.n);
  });
}

/**
 * Исполнители заново с сервера — после правок, где сервер сам заводит исполнителей (новые имена
 * в «При участии») или убирает тех, у кого ничего не осталось. Перерисовка — только если список изменился.
 */
async function reloadArtists() {
  let rows;
  try {
    rows = await api("/artists");
  } catch {
    return;
  }
  const before = AR.map(a => a.id).join();
  AR = rows.map(mapArtist);
  refreshArtistPics();
  if (AR.map(a => a.id).join() != before) rerender();
}

/** Треки заново с сервера — когда правка порядка не прошла и экран разошёлся с сервером. */
async function reloadTracks() {
  try {
    T = (await api("/tracks")).map(mapTrack);
  } catch {
    return;
  }
  rerender();
}

/** Весь каталог заново — после объединения исполнителей альбомы, подписи треков и участие переехали. */
async function reloadCatalog() {
  try {
    await loadCatalog();
  } catch {
    return;
  }
  S.sim = {};   // похожие считались по старому составу
}

/** Ждёт цвета картинок не дольше 2,2 с, чтобы не задерживать первый показ; остальное перекрасится по готовности. */
async function warmColors() {
  const primed = primeColors().then(changed => {
    if (!changed) return;
    recolor();
    if (S.ready) {
      render();
      ui();
    }
  });
  await Promise.race([primed, new Promise(resolve => setTimeout(resolve, 2200))]);
  recolor();
}

/** После правки каталога: новые картинки перекрашивают свои карточки. */
function refreshColors() {
  primeColors().then(changed => {
    if (!changed) return;
    recolor();
    rerender();
    ui();
  });
}

/** Цвет нового альбома для записи в базу: по обложке, а без неё — по названию. */
async function colorForNew(url, key) {
  const pair = url ? await pairFromImage(absUrl(url)) : null;
  return (pair || pairFromName(key)).join(",");
}


/* ==========================================================================
   Акцентные цвета интерфейса
   Цвет обложки (--a, --b) одинаков в обеих темах. Под тему подстраиваются
   только производные цвета — и всегда в том же оттенке. Расчёт идёт в OKLCH:
   там оттенок не «плывёт» при изменении светлоты, как в HSL.
     --am  подсветка фона, плеера и теней (в светлой теме — пастельная);
     --ac  заливка кнопок, --on — текст на ней, --tx — акцентный текст.
   ========================================================================== */

const isDark = () => document.documentElement.dataset.eff == "dark";

const toLinear = v => (v /= 255) <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
const fromLinear = v => v <= .0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - .055;

/** #rrggbb → [L, C, h] в OKLCH. */
function toOklch(hex) {
  const r = toLinear(parseInt(hex.slice(1, 3), 16)), g = toLinear(parseInt(hex.slice(3, 5), 16)), b = toLinear(parseInt(hex.slice(5, 7), 16));
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const A = 1.9779984951 * l - 2.4285922050 * m + .4505937099 * s;
  const B = .0259040371 * l + .7827717662 * m - .8086757660 * s;
  return [.2104542553 * l + .7936177850 * m - .0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

/** OKLCH → линейный RGB (каналы могут выйти за пределы [0, 1]). */
function oklchToLinearRgb(L, C, h) {
  const A = C * Math.cos(h * Math.PI / 180), B = C * Math.sin(h * Math.PI / 180);
  const l = (L + .3963377774 * A + .2158037573 * B) ** 3;
  const m = (L - .1055613458 * A - .0638541728 * B) ** 3;
  const s = (L - .0894841775 * A - 1.2914855480 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.7076147010 * s
  ];
}

/** OKLCH → #rrggbb. Если цвет не помещается в sRGB, уменьшаем насыщенность, сохраняя оттенок и светлоту. */
function oklchToHex(L, C, h) {
  L = clamp(L, 0, 1);
  const inGamut = rgb => rgb.every(v => v >= -1e-4 && v <= 1.0001);
  let rgb = oklchToLinearRgb(L, C, h);
  if (!inGamut(rgb)) {
    let lo = 0, hi = C;   // бинарный поиск максимальной насыщенности
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinearRgb(L, mid, h))) lo = mid; else hi = mid;
    }
    rgb = oklchToLinearRgb(L, lo, h);
  }
  return "#" + rgb.map(v => Math.round(clamp(fromLinear(clamp(v, 0, 1)), 0, 1) * 255).toString(16).padStart(2, "0")).join("");
}

/** Пастельный тон того же цвета для подсветки в светлой теме; серые остаются серыми. */
function ambient(hex) {
  const [, C, h] = toOklch(hex);
  return oklchToHex(.83, C < .035 ? 0 : Math.min(C * .9, .11), h);
}

/** Затемнение у цветных плашек — тёмный тон того же оттенка, а не чёрный. */
function shade(hex) {
  const [L, C, h] = toOklch(hex);
  return oklchToHex(clamp(L * .55, .17, .3), C, h);
}

/** Относительная яркость по WCAG. */
function luminance(hex) {
  const channel = i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
  };
  return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5);
}

function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

const INK = "#12141a";
/** Тёмный или белый текст — что читается лучше на заданном фоне. */
const textOn = bg => contrast(bg, INK) >= contrast(bg, "#ffffff") ? INK : "#ffffff";

/** CSS-переменные карточки или плашки в цвете её обложки. */
function colorVars([main, dark]) {
  // --am у каждой карточки свой, иначе тень и подсветка брались бы от играющего трека;
  // --po — значок на кнопке «Слушать» в цвете карточки
  let css = `--a:${main};--b:${dark};--am:${isDark() ? main : ambient(main)};--po:${textOn(main)}`;
  if (!isDark()) {
    // светлая тема: на светлых цветах (золото, жёлтый, мята) плашка без затемнения и с тёмным текстом
    const sh = shade(dark);
    css += (luminance(main) > .4 ? ";--ci:#14161c;--cs:none;--co:transparent" : `;--co:${sh}`) + `;--cm:${sh}`;
  }
  return css;
}

/** Акцент интерфейса под тему с проверкой контраста текста. */
function accent(pair, dark) {
  const [L, C0, h] = toOklch(pair[0]), gray = C0 < .035, C = gray ? 0 : C0;   // чёрные и серые обложки — нейтральный акцент
  if (dark) {
    const ac = oklchToHex(gray ? .86 : clamp(L, .68, .86), C, h);
    let tl = gray ? .86 : Math.max(L + .1, .76), tx = oklchToHex(tl, C, h);
    for (let i = 0; i < 20 && contrast(tx, "#0b0d12") < 5.5; i++) {
      tl = Math.min(.97, tl + .02);
      tx = oklchToHex(tl, C, h);
    }
    return { ac, tx, on: textOn(ac) };
  }

  if (gray) {
    const g = oklchToHex(.3, C, h);
    return { ac: g, tx: g, on: "#ffffff" };
  }
  let tl = Math.min(L, .52), tx = oklchToHex(tl, C, h);
  for (let i = 0; i < 25 && contrast(tx, "#ececf2") < 4.6; i++) {
    tl = Math.max(.15, tl - .02);
    tx = oklchToHex(tl, C, h);
  }
  // кнопку можно затемнить не больше чем на 0,08, чтобы белый текст читался;
  // светлые цвета остаются светлыми — с тёмным текстом
  const al = clamp(L, .42, .72);
  for (let d = 0; d <= .0801; d += .02) {
    const ac = oklchToHex(al - d, C, h);
    if (contrast(ac, "#ffffff") >= 4.5) return { ac, tx, on: "#ffffff" };
  }
  const ac = oklchToHex(al, C, h);
  return { ac, tx, on: textOn(ac) };
}

function paintAccent(pair) {
  const dark = isDark(), k = accent(pair, dark), root = document.documentElement.style;
  root.setProperty("--am", dark ? pair[0] : ambient(pair[0]));
  root.setProperty("--ac", k.ac);
  root.setProperty("--tx", k.tx);
  root.setProperty("--on", k.on);
  // готовые значения — для index.html: страница окрашивается ещё до загрузки script.js
  try {
    const vars = {};
    ["--a", "--b", "--am", "--ac", "--tx", "--on"].forEach(v => { vars[v] = root.getPropertyValue(v); });
    localStorage.setItem("echo.acv", JSON.stringify(vars));
  } catch { }
}

/** Выбранная тема: light, dark или auto (как в системе). */
function themePref() {
  try { return localStorage.getItem("echo.theme") || "auto"; } catch { return "auto"; }
}

/** data-theme — выбор пользователя, data-eff — фактическая тема (для auto — по системе). */
function applyTheme(pref) {
  const root = document.documentElement;
  if (pref == "light" || pref == "dark") root.dataset.theme = pref; else delete root.dataset.theme;
  const dark = pref == "dark" || (pref != "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  root.dataset.eff = dark ? "dark" : "light";
  const meta = $("meta[name=theme-color]");
  if (meta) meta.content = dark ? "#000000" : "#f3f3f6";
  if (S.ac) paintAccent(S.ac);
}

try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(themePref())); } catch { }


/* ==========================================================================
   Состояние
   ========================================================================== */

/** Каталог: треки, исполнители, альбомы, плейлисты. */
let T = [], AR = [], AL = [], PL = [];

const S = {
  ready: false,             // каталог загружен
  err: "",                  // ошибка загрузки (экран «Нет связи»)

  // сессия
  token: localStorage.getItem("echo.token") || "",
  role: "guest",            // guest | user | mod
  userId: null,
  name: "",
  email: "",
  avatar: "",
  greeting: "",             // персональное приветствие от сервера (см. showGreeting)

  // плеер
  cur: null,                // id текущего трека
  play: false,
  pos: 0,                   // позиция, с
  pend: null,               // перемотка, отложенная до загрузки метаданных файла
  q: [],                    // очередь воспроизведения
  sh: false,                // перемешивание
  rp: 0,                    // повтор: 0 — нет, 1 — очередь, 2 — трек
  vol: .7,
  pv: 0,                    // громкость до выключения звука
  np: "",                   // ключ отрисованного блока «Сейчас играет»
  ac: null,                 // цвет страницы — пара играющего трека

  // медиатека; в наборах лайков последний лайк — первый
  liked: new Set(),
  alLiked: new Set(),
  arLiked: new Set(),
  plLiked: new Set(),
  hist: [],                 // недавно игравшие треки, свежие — первыми (см. «История прослушиваний»)
  noTr: new Set(),          // «Не рекомендовать»: треки и исполнители (см. loadLikes)
  noAr: new Set(),
  rec: null,                // подборки: { day, hour, forYou, forHour, artists, genres, popular } — и для гостя
  daily: null,              // трек дня: { day, id }

  // навигация
  v: ["home"],              // экран: [имя, параметр]
  st: "all",                // вкладка поиска
  lpt: "mine",              // плейлисты в медиатеке: mine | liked
  ex: {},                   // раскрытые блоки «Показать ещё»
  sim: {},                  // похожие исполнители: id исполнителя → [id…]; null — загружаются
  people: {},               // страницы пользователей: id → { n, img, at }; null — загружается, false — нет такого

  // панель модератора
  mt: "stats",              // вкладка: stats | users | pls | fb | cont
  statDays: 30,             // период статистики, дней
  stats: null,              // отчёт статистики с сервера (за период stats.days; пока грузится другой — прежний)
  statsDim: false,          // на экране — приглушённый прежний отчёт (см. statsBody)
  fb: null,                 // обратная связь для модератора: { open, done, openCount }
  fbv: "open",              // её раздел: open (новые) | done (учтённые)
  fbKind: "idea",           // окно отзыва: idea (предложение) | bug (проблема)
  ct: "ar",                 // раздел контента: ar | al | tr
  users: null,
  mq: { users: "", pls: "", fb: "", ar: "", al: "", tr: "" },   // строки поиска по спискам
  bx: {},                   // раскрытые подробности в строках
  pd: null,                 // удаление, ждущее пароля: { path, after }

  // интерфейс
  auth: "in",               // окно входа: in | reg | code (код регистрации) | forgot | reset (новый пароль) | help, helpdone (код не пришёл)
  helpBack: "code",         // с какого шага ввода кода открыли «Код не пришёл?» (code | reset)
  authMail: "",             // почта, на которую отправлен код
  codeInConsole: false,     // тестовый код доступен в терминале локального сервера
  regDraft: null,           // введённые при регистрации имя и почта — чтобы вернуться и исправить
  resendAt: 0,              // когда можно запросить код повторно (мс)
  mr: null,                 // прямоугольник кнопки, у которой открыто меню
  pendAdd: null,            // трек, который попадёт в создаваемый плейлист
  fk: null,                 // трек, показанный в полноэкранном режиме
  fsP: null,                // первая точка курсора в полноэкранном режиме
  fsUsed: false,            // подсказки уже не нужны
  armUsed: false,
  dling: false,             // идёт скачивание
  vr: false,                // экран и прокрутка уже восстановлены после перезагрузки
  sr: false
};

// Настройки, которые помнит браузер
try {
  S.lpt = localStorage.getItem("echo.lpt") == "liked" ? "liked" : "mine";
  S.sh = localStorage.getItem("echo.sh") == "1";
  S.rp = clamp(+localStorage.getItem("echo.rp") || 0, 0, 2);
  S.vol = clamp(+(localStorage.getItem("echo.vol") ?? .7), 0, 1);
} catch { }


/* ==========================================================================
   История прослушиваний (раздел «История» в медиатеке; её же не предлагает автопродолжение)
   Гость: хранится в этом браузере (echo.hist). Вошедший: общая для всех его устройств —
   засчитанные прослушивания с сервера (GET /history); включённое на этой вкладке появляется
   в ней сразу, не дожидаясь, пока сервер засчитает прослушивание.
   ========================================================================== */

const HISTORY_MAX = 50;          // сколько последних треков помнить
const HISTORY_REFRESH = 60e3;    // медиатека подтягивает историю с сервера не чаще раза в минуту

let playedHere = [];             // вошедший: включённое на этой вкладке — { id, at (мс) }
let historyLoadedAt = 0;         // когда история последний раз пришла с сервера

/** История гостя из браузера. */
function guestHistory() {
  try {
    const list = JSON.parse(localStorage.getItem("echo.hist") || "[]");
    return Array.isArray(list) ? list.filter(Number.isInteger).slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

S.hist = guestHistory();

/** Трек включили — он первым в истории (без повторов). */
function rememberPlay(id) {
  S.hist = [id, ...S.hist.filter(h => h != id)].slice(0, HISTORY_MAX);
  if (loggedIn()) playedHere = [{ id, at: Date.now() }, ...playedHere.filter(p => p.id != id)].slice(0, HISTORY_MAX);
  else try { localStorage.setItem("echo.hist", JSON.stringify(S.hist)); } catch { }
}

/**
 * История вошедшего с сервера. Включённое здесь, но ещё не засчитанное, встаёт на своё место
 * по времени. Нет связи — остаётся прежний список.
 */
async function loadHistory() {
  if (!loggedIn()) return;
  try {
    const rows = await api("/history");
    const server = rows.map(r => ({ id: r.trackID, at: +(parseDbTime(r.listenedAt) || 0) }));
    const newestFirst = [...playedHere, ...server].sort((a, b) => b.at - a.at).map(p => p.id);
    S.hist = [...new Set(newestFirst)].filter(id => track(id)).slice(0, HISTORY_MAX);
    historyLoadedAt = Date.now();
    try { localStorage.removeItem("echo.hist"); } catch { }   // у вошедшего история только на сервере
  } catch (e) {
    if (e.status == 401) endSession();
  }
}

/** Медиатеку открыли: история могла пополниться на других устройствах — подтягиваем и дорисовываем. */
function refreshHistory() {
  if (!loggedIn() || Date.now() - historyLoadedAt < HISTORY_REFRESH) return;
  historyLoadedAt = Date.now();   // пока ждём ответ, повторные открытия запрос не повторяют
  const before = S.hist.join();
  loadHistory().then(() => {
    const box = $("#lhist");
    if (S.hist.join() == before || !box || !onView("lib")) return;
    box.innerHTML = historyBlock();
    stagger();
  });
}

/** «Очистить историю»: у вошедшего — на всех устройствах (сами прослушивания сервер хранит для статистики). true — очищено. */
async function clearHistory() {
  if (loggedIn() && !(await act(() => api("/history", { method: "DELETE" })))) return false;
  S.hist = [];
  playedHere = [];
  try { localStorage.removeItem("echo.hist"); } catch { }
  return true;
}


/* ==========================================================================
   Запросы к API
   ========================================================================== */

/**
 * Запрос к API: объект в body уходит как JSON, FormData — как есть.
 * При ошибке бросает Error с текстом сервера (message) и HTTP-статусом (status).
 */
async function api(path, opt = {}) {
  const method = opt.method || "GET";
  const headers = { ...(opt.headers || {}) };
  if (S.token) headers.Authorization = "Bearer " + S.token;
  // при входе сервер привяжет прослушивания гостя к аккаунту: один человек — один слушатель
  // гость (браузер) — при входе к аккаунту привязываются его прослушивания, а подборки строятся и без входа
  if (path.startsWith("/auth/") || path.startsWith("/recommendations")) headers["X-Guest-Id"] = guestId();

  let body = opt.body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }

  // Пока идёт запись, защита в index.html не даёт сторожу файлов перезагрузить страницу
  const write = method !== "GET";
  if (write) markWrite(+1);
  let res;
  try {
    res = await fetch(API + path, { method, headers, body });
  } catch {
    // тексты ошибок остаются русскими ключами: переводятся при показе (tMsg в toast и V.err)
    throw Object.assign(new Error("Нет связи с сервером. Проверьте, что он запущен."), { net: true });
  } finally {
    if (write) markWrite(-1);
  }

  let data = null;
  try { data = await res.json(); } catch { }
  if (!res.ok) throw Object.assign(new Error((data && data.message) || `Ошибка сервера (${res.status})`), { status: res.status, data });
  return data;
}

function markWrite(delta) {
  window.__echoBusy = Math.max(0, (window.__echoBusy || 0) + delta);
  window.__echoWrite = Date.now();
}

/**
 * Действие с сервером: ошибку показывает уведомлением, при истёкшей сессии или
 * блокировке аккаунта выходит из него. fail — откат оптимистичных изменений.
 * Возвращает результат fn или undefined при ошибке.
 */
async function act(fn, fail) {
  try {
    return await fn();
  } catch (e) {
    if (isBanError(e)) kickBanned(e);   // заблокировали — выход и окно с причиной (и при попытке входа)
    else if (S.token && e.status == 401) {
      endSession();
      toast(t("Сессия истекла. Войдите снова."));
      rerender();
    } else toast(e.message);
    if (fail) fail(e);
    return undefined;
  }
}


/* ==========================================================================
   Ответы API → объекты клиента
   ========================================================================== */

const mapArtist = a => ({
  id: a.artistID,
  n: a.name,
  img: a.avatarUrl || "",
  pic: a.avatarUrl || "",   // что показывать вместо аватара, если его нет, — см. refreshArtistPics
  desc: a.description || "",
  links: String(a.socialLinks || ""),
  ml: a.monthlyListeners || 0,
  wk: a.weeklyPlays || 0,
  c: coverPair(a.avatarUrl, "", "ar" + a.artistID + a.name)
});

function mapAlbum(row) {
  const a = {
    id: row.albumID,
    n: row.title,
    ar: row.artistID,
    d: row.releaseDate || "",
    y: yearOf(row.releaseDate),
    img: row.coverUrl || "",
    raw: row.color || "",
    cc: row.customColor || ""
  };
  a.c = albumPair(a);
  return a;
}

/** Приглашённые исполнители (feat.) по порядку; каждый — исполнитель каталога (id = 0 — запись ещё не связана). */
const mapFeats = list => (list || []).map(f => ({ id: f.artistID || 0, n: String(f.name || "") })).filter(f => f.n);

/** Исполнитель трека берётся из его альбома, поэтому альбомы должны быть загружены раньше. */
const mapTrack = row => ({
  id: row.trackID,
  t: row.title,
  al: row.albumID,
  ar: (AL.find(a => a.id == row.albumID) || {}).ar,
  an: row.artistName || "",
  ft: mapFeats(row.feats),
  d: +row.duration || 0,
  g: row.genre || "",
  pc: +row.playCount || 0,
  url: row.audioUrl || "",
  au: row.author || "",
  lb: row.label || "",
  ps: row.phonogramSource || "",
  mk: row.createdAt || "",
  pos: +row.position || 0          // место в альбоме (0 — не задано, см. byAlbumOrder)
});

const mapPlaylist = p => ({
  id: p.playlistID,
  n: p.title,
  ds: p.description || "",
  o: p.owner || "",
  oa: p.ownerAvatar || "",          // аватар автора (рядом с его именем на странице плейлиста)
  uid: p.userID,
  tr: (p.trackIds || []).filter(id => T.some(t => t.id == id)),
  img: p.coverUrl && !/^pal:/.test(p.coverUrl) ? p.coverUrl : "",   // "pal:…" — обложка-палитра из старых версий
  ca: p.createdAt || "",
  h: p.privacyStatus == "Hidden",
  priv: p.privacyStatus == "Private",
  hrs: p.hideReason || "",
  hat: p.hiddenAt || "",
  req: p.unblockRequest || "",
  reqAt: p.unblockRequestAt || "",
  rply: p.appealReply || ""
});


/* ==========================================================================
   Загрузка данных и сессия
   ========================================================================== */

async function loadCatalog() {
  const [tracks, artists, albums] = await Promise.all([api("/tracks"), api("/artists"), api("/albums")]);
  AR = artists.map(mapArtist);
  AL = albums.map(mapAlbum);
  T = tracks.map(mapTrack);
  refreshArtistPics();

  await loadDaily(true);
  S.liked = new Set([...S.liked].filter(id => track(id)));
  S.hist = S.hist.filter(id => track(id));

  // трек, на котором остановились до перезагрузки
  if (!S.cur) {
    try {
      const id = +localStorage.getItem("echo.cur");
      if (id && track(id)) S.cur = id;
    } catch { }
  }
  if (!track(S.cur)) {
    const first = T.find(canPlay) || T[0];
    S.cur = first ? first.id : null;
    S.pos = 0;
    S.q = [];
    QUEUE.list = [];
  }
}

async function loadPlaylists() {
  try {
    PL = (await api("/playlists")).map(mapPlaylist);
  } catch (e) {
    if (e.status == 401) endSession(); else PL = [];
  }
}

/** Избранные треки, лайки альбомов, исполнителей и плейлистов и отметки «Не рекомендовать». */
async function loadLikes() {
  if (!S.token) {
    S.liked = new Set();
    S.alLiked = new Set();
    S.arLiked = new Set();
    S.plLiked = new Set();
    S.noTr = new Set();
    S.noAr = new Set();
    return;
  }
  const keepOld = () => { };   // при сбое остаются прежние значения
  await Promise.all([
    api("/favorites").then(ids => { S.liked = new Set(ids.filter(id => track(id))); }).catch(keepOld),
    api("/favorites/albums").then(ids => { S.alLiked = new Set(ids); }).catch(keepOld),
    api("/favorites/artists").then(ids => { S.arLiked = new Set(ids); }).catch(keepOld),
    api("/playlists/likes").then(ids => { S.plLiked = new Set(ids); }).catch(keepOld),
    api("/dislikes").then(r => {
      S.noTr = new Set(r.tracks);
      S.noAr = new Set(r.artists);
    }).catch(keepOld)
  ]);
}

/** Всё, что зависит от пользователя. */
const loadUserData = () => Promise.all([loadLikes(), loadPlaylists(), loadRecs(true), loadHistory()]);

function setUser(u) {
  S.userId = u.userId;
  S.name = u.username;
  S.email = u.email || "";
  S.avatar = u.avatarUrl || "";
  S.role = u.isModerator ? "mod" : "user";
  S.greeting = u.greeting || "";   // см. showGreeting
}

/** Выход из аккаунта, в том числе принудительный — по истёкшему токену. */
function endSession() {
  Object.assign(S, { token: "", role: "guest", userId: null, name: "", email: "", avatar: "", greeting: "", users: null, rec: null });
  S.liked = new Set();
  S.alLiked = new Set();
  S.arLiked = new Set();
  S.plLiked = new Set();
  S.noTr = new Set();
  S.noAr = new Set();
  // история аккаунта не остаётся на экране после выхода — дальше история гостя этого браузера
  S.hist = guestHistory();
  playedHere = [];
  historyLoadedAt = 0;
  localStorage.removeItem("echo.token");
  if (onView("mod")) S.v = ["home"];   // панель модератора гостю недоступна
}

async function startSession(res) {
  S.token = res.token;
  localStorage.setItem("echo.token", S.token);
  // прослушивания гостя сервер переносит в аккаунт — дальше история общая, с сервера
  try { localStorage.removeItem("echo.hist"); } catch { }
  setUser(res.user);
  await loadUserData();
  warmColors();
}

/** После выхода или удаления аккаунта: браузер дальше — новый гость, подборки и экраны — гостевые. */
function becomeGuest() {
  endSession();
  newGuestId();   // этот браузер дальше — новый гость, а не вышедший пользователь
  S.hist = [];    // и история у нового гостя своя
  try { localStorage.removeItem("echo.hist"); } catch { }
  S.v = ["home"];
  loadPlaylists().then(render);
  loadRecs(true).then(rerender);   // подборки — уже как для гостя этого браузера
  render();
}

/** Проверяет сохранённый токен при запуске. */
async function restoreSession() {
  if (!S.token) return;
  try {
    setUser(await api("/auth/me"));
  } catch (e) {
    if (e.status != 401 && e.status != 403) return;   // нет связи — токен не трогаем
    if (isBanError(e)) return kickBanned(e);        // аккаунт заблокирован — окно с причиной и сроком
    endSession();
  }
}

/* ===== Блокировка аккаунта во время работы =====
   Модератор может заблокировать человека, пока тот на сайте. Сайт узнаёт об этом из любого ответа
   403 «Аккаунт заблокирован…», а кроме того сам проверяет сессию (GET /auth/me) раз в SESSION_CHECK мс,
   пока вкладка на экране, и сразу, когда на неё возвращаются. Узнав о блокировке, сразу выходит
   из аккаунта и показывает окно: причина, когда заблокирован и до какого времени. */

const SESSION_CHECK = 20000;   // как часто проверять сессию, мс
const SESSION_GAP = 8000;      // не чаще, чем раз в столько мс (фокус и видимость приходят пачкой)
let sessionCheckedAt = 0;

/** Ответ сервера — блокировка аккаунта. */
const isBanError = e => !!e && e.status == 403 && /^Аккаунт заблокирован/.test(e.message || "");

/** Выход из-за блокировки (если сессия была) и окно с подробностями. */
function kickBanned(e) {
  const wasIn = !!S.token;
  if (wasIn) {
    endSession();
    rerender();
  }
  modal(bannedModal(e, wasIn), "banm");
}

/** Окно блокировки: подробности из ответа сервера (ban), без них — сам текст ответа. */
function bannedModal(e, wasIn) {
  const ban = e.data && e.data.ban;
  const lead = wasIn ? t("Модератор заблокировал ваш аккаунт, и вы вышли из него. Слушать музыку можно и без входа.")
    : t("Войти в этот аккаунт пока нельзя. Слушать музыку можно и без входа.");
  let details = `<p class="pre">${esc(tMsg(e.message))}</p>`;
  if (ban) {
    const forever = isForever(ban.bannedUntil);
    const rows = [
      [t("Причина"), ban.reason ? esc(ban.reason) : t("не указана")],
      ban.bannedAt ? [t("Заблокирован"), fmtDateTime(ban.bannedAt)] : null,
      [t("Срок"), forever ? t("навсегда") : t("до {date}", { date: fmtDateTime(ban.bannedUntil) })]
    ].filter(Boolean);
    details = `<dl class="bani">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` +
      (forever ? "" : `<p class="hint">${t("Когда срок закончится, просто войдите снова — плейлисты и лайки сохранятся.")}</p>`);
  }
  return `<div class="banic">${icon("shield")}</div><h3>${t("Аккаунт заблокирован")}</h3><p class="lead">${lead}</p>${details}` +
    `<button class="btn p" data-a="closem">${t("Понятно")}</button>`;
}

/** Проверка сессии: заблокирован — выход с окном, токен больше не действует — выход с уведомлением. */
async function checkSession() {
  if (!S.token || !S.ready || document.hidden || Date.now() - sessionCheckedAt < SESSION_GAP) return;
  sessionCheckedAt = Date.now();
  const token = S.token;
  try {
    await api("/auth/me");
  } catch (e) {
    if (S.token !== token) return;   // пока ждали, уже вышли или вошли заново
    if (isBanError(e)) kickBanned(e);
    else if (e.status == 401) {
      endSession();
      toast(t("Сессия истекла. Войдите снова."));
      rerender();
    }
  }
}

setInterval(checkSession, SESSION_CHECK);
addEventListener("focus", checkSession);
document.addEventListener("visibilitychange", checkSession);

async function boot() {
  S.err = "";
  try {
    await loadCatalog();
    await restoreSession();
    await loadUserData();
    await warmColors();
    restoreView();
    S.ready = true;
  } catch (e) {
    S.err = e.message;
    S.ready = false;
  }
  S.np = "";
  render();
  restoreScroll();
  showGreeting();   // затем — сообщения модератора
  scheduleRecs();
}


/* ==========================================================================
   Персональные подборки
   «Специально для вас» обновляется раз в день, «Для этого часа» — каждый час,
   по местному времени пользователя. Сами подборки считает сервер.
   ========================================================================== */

const localDayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

/**
 * Загружает подборки, если сменился день или час (force — в любом случае). true — если обновились.
 * Работает и для гостя: сервер узнаёт его по X-Guest-Id и подбирает по его прослушиваниям.
 */
async function loadRecs(force) {
  const day = localDayKey(), hour = new Date().getHours();
  if (!force && S.rec && S.rec.day == day && S.rec.hour == hour) return false;
  try {
    const r = await api(`/recommendations?day=${day}&hour=${hour}&tz=${-new Date().getTimezoneOffset()}`);
    S.rec = {
      day,
      hour,
      forYou: (r.forYou || []).filter(id => track(id)),
      forHour: (r.forHour || []).filter(id => track(id)),
      artists: r.artists || [],
      genres: r.genres || [],
      popular: (r.popular || []).filter(id => track(id))
    };
    return true;
  } catch (e) {
    if (e.status == 401) endSession();
    return false;
  }
}

/**
 * Трек дня выбирает сервер: случайно, одинаково для всех и без повторов,
 * пока не пройдены все треки. Меняется в местную полночь. true — если сменился.
 */
async function loadDaily(force) {
  const day = localDayKey();
  if (!force && S.daily && S.daily.day == day) return false;
  try {
    const r = await api(`/tracks/daily?day=${day}`);
    S.daily = r.trackId ? { day, id: r.trackId } : null;
    return true;
  } catch {
    return false;   // без связи остаётся прежний трек дня (или плитка не показывается)
  }
}

let recTimer = 0;

/** В начале каждого часа обновляет подборки, а в полночь — ещё и дневную подборку и трек дня. */
function scheduleRecs() {
  clearTimeout(recTimer);
  const now = new Date(), next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 2, 0);   // +2 с — чтобы точно попасть в новый час
  recTimer = setTimeout(async () => {
    const [recs, daily] = await Promise.all([loadRecs(), loadDaily()]);
    if ((recs || daily) && onView("home", "hour")) rerender();
    scheduleRecs();
  }, +next - +now);
}


/* ==========================================================================
   Навигация: экран, прокрутка, история браузера
   Экран (S.v) запоминается в sessionStorage, поэтому перезагрузка не
   сбрасывает на главную. Каждый новый экран добавляет запись в историю
   браузера — работают «Назад» и «Вперёд», хотя адрес страницы не меняется.
   ========================================================================== */

const VIEWS = ["home", "search", "lib", "artist", "album", "pl", "genre", "mod", "hour", "mix", "queue", "user"];

const onView = (...names) => names.includes(S.v[0]);

/** Можно ли показать экран: он существует и на него хватает прав. */
function isViewValid(v) {
  if (!Array.isArray(v) || !VIEWS.includes(v[0])) return false;
  switch (v[0]) {
    case "mod": return S.role == "mod";
    case "hour": return loggedIn();
    case "mix": return Object.prototype.hasOwnProperty.call(MIXES, v[1]);
    case "artist": return !!artist(v[1]).id;
    case "album": return !!album(v[1]).id;
    case "pl": return !!playlist(v[1]);
    case "queue": return !!track(S.cur);
    case "user": return +v[1] > 0;
    default: return true;
  }
}

function saveView() {
  try { sessionStorage.setItem("echo.view", JSON.stringify(S.v)); } catch { }
}

/** Экран и прокрутка восстанавливаются один раз — при первой загрузке. */
function restoreView() {
  if (S.vr) return;
  S.vr = true;
  try {
    const v = JSON.parse(sessionStorage.getItem("echo.view") || "null");
    if (isViewValid(v)) S.v = v;
  } catch { }
}

function restoreScroll() {
  if (S.sr) return;
  S.sr = true;
  try {
    const y = +sessionStorage.getItem("echo.scroll");
    if (y > 0) scrollTo({ top: y, behavior: "instant" });
  } catch { }
}

if ("scrollRestoration" in history) history.scrollRestoration = "manual";

/** Текущая запись истории: экран, его ключ и прокрутка; pop — переход «назад/вперёд» в процессе. */
const HIST = { y: 0, v: null, key: null, pop: false };
const viewKey = v => JSON.stringify(v);

/** Вызывается из render(): новый экран добавляет запись, перерисовка того же экрана — нет. */
function histSync() {
  const key = viewKey(S.v);
  if (HIST.pop) HIST.pop = false;   // запись уже есть — браузер на неё перешёл
  else {
    try {
      if (HIST.key === null) history.replaceState({ v: S.v, y: HIST.y, st: S.st }, "");
      else if (key !== HIST.key) {
        // уходящей записи — где был пользователь: экран, вкладка поиска, прокрутка
        history.replaceState({ v: HIST.v, y: HIST.y, st: S.st }, "");
        history.pushState({ v: S.v, y: 0, st: S.st }, "");
      }
    } catch { }
  }
  HIST.v = S.v;
  HIST.key = key;
}

/** Поисковый запрос меняет S.v без перерисовки — запоминаем его для истории. */
function histNote() {
  HIST.v = S.v;
  HIST.key = viewKey(S.v);
}

addEventListener("popstate", e => {
  const state = e.state;
  // картинка на весь экран — своя запись истории: «назад» закрывает её и больше ничего не делает
  if (LB_HIST.skip) {
    LB_HIST.skip = false;   // это мы сами убрали её запись после закрытия кнопкой или Esc
    return;
  }
  const lb = $("#lb");
  if (lb && !lb._closing) return zoomOut(true);
  if (state && state.lb) return;   // «вперёд» на запись уже закрытой картинки — экран тот же
  if (!S.ready || !state) return;
  const valid = isViewValid(state.v);
  leaveFs();
  $("#menu").hidden = true;
  closeModal();
  HIST.pop = true;
  S.v = valid ? state.v : ["home"];
  if (state.st) S.st = state.st;
  render();
  // «Назад» и «вперёд» возвращают на уже виденную страницу — она встаёт сразу, без каскада появления:
  // иначе после прокрутки вниз карточки на месте прокрутки проявлялись по одной, как при медленной сети
  skipEntrance($("#mn"), true);
  const y = valid ? state.y || 0 : 0;
  HIST.y = y;
  requestAnimationFrame(() => scrollTo({ top: y, behavior: "instant" }));
});

addEventListener("scroll", () => {
  const y = Math.round(scrollY);
  HIST.y = y;
  if (S.ready) {
    try { sessionStorage.setItem("echo.scroll", String(y)); } catch { }
  }
  // шапка уплотняется и получает фон при прокрутке
  const top = $("#top");
  top.classList.toggle("scrolled", scrollY > 8);
  top.style.setProperty("--sc", Math.min(scrollY / 140, 1).toFixed(2));
}, { passive: true });


/* ==========================================================================
   Выборки из каталога
   ========================================================================== */

// n — геттер: заглушки создаются один раз, а язык можно сменить в любой момент
const UNKNOWN_ARTIST = { id: 0, get n() { return t("Неизвестный исполнитель"); }, c: NEUTRAL_PAIR, img: "", desc: "", ml: 0, wk: 0, links: "" };
const NO_ALBUM = { id: 0, get n() { return t("Без альбома"); }, ar: 0, y: "", img: "", c: NEUTRAL_PAIR };

const track = id => T.find(x => x.id == id);
const artist = id => AR.find(x => x.id == id) || { ...UNKNOWN_ARTIST };
const album = id => AL.find(x => x.id == id) || { ...NO_ALBUM };
const playlist = id => PL.find(p => p.id == id);

/** Подпись основного исполнителя у трека: может отличаться от имени в карточке исполнителя. */
const artistName = x => x.an || artist(x.ar).n;

/** Приглашённые исполнители трека (feat.): [{ id, n }]. */
const featsOf = x => (x && x.ft) || [];

/** Исполнитель из каталога или undefined: ссылку можно дать только на того, кто есть на сайте. */
const catalogArtist = id => id ? AR.find(a => a.id == id) : undefined;

/**
 * Все исполнители трека по порядку: основной, затем приглашённые. id — страница исполнителя
 * на сайте (0 — страницы нет), n — имя; у исполнителя из каталога — актуальное имя оттуда.
 */
function trackArtists(x) {
  const main = { id: catalogArtist(x.ar) ? x.ar : 0, n: artistName(x) };
  return [main, ...featsOf(x).map(f => {
    const a = catalogArtist(f.id);
    return a ? { id: a.id, n: a.n } : { id: 0, n: f.n };
  })];
}

/** Исполнители трека одной строкой: «Основной, Гость 1, Гость 2». */
const artistLine = x => trackArtists(x).map(a => a.n).join(", ");

/** То же разметкой: у кого есть страница на сайте — ссылка на неё, остальные — просто имя. */
const artistLinks = x => trackArtists(x).map(a => a.id
  ? `<a href="#" class="arl" data-a="goarid" data-id="${a.id}" draggable="false">${esc(a.n)}</a>`
  : `<span>${esc(a.n)}</span>`).join(", ");

/** Название с приглашёнными, как принято в именах файлов: «Трек (feat. A, B)». */
const titleWithFeats = x => featsOf(x).length
  ? `${x.t} (feat. ${trackArtists(x).slice(1).map(a => a.n).join(", ")})`
  : x.t;
const canPlay = x => !!(x && x.url);
const loggedIn = () => S.role != "guest";

const myPlaylists = () => PL.filter(p => p.uid == S.userId);
/** Скрытые плейлисты видят только владелец и модераторы. */
const visiblePlaylists = () => PL.filter(p => !p.h || S.role == "mod" || p.uid == S.userId);

/** Номер узора-заглушки для обложки без картинки (data-p). */
const coverPattern = id => (+id || 0) % 6;
const trackPair = id => {
  const x = track(id);
  return x ? album(x.al).c : NEUTRAL_PAIR;
};
const trackCover = x => x ? album(x.al).img : "";
/** Обложка плейлиста: своя картинка, иначе обложка верхнего трека. */
const playlistCover = p => p.img || trackCover(track(p.tr[0]));
/** Цвета обложки и сама картинка (--img); px — уменьшить картинку до такого размера (см. sized). */
const coverStyle = (pair, img, px) => colorVars(pair) + (img ? ";--img:" + cssUrl(px ? sized(img, px) : img) : "");

/** По убыванию прослушиваний, при равенстве — в порядке каталога. */
const byPlays = (a, b) => (b.pc - a.pc) || (a.id - b.id);
const popularTracks = n => T.filter(x => x.pc > 0).sort(byPlays).slice(0, n).map(x => x.id);
const albumsByDate = () => [...AL].sort((a, b) => String(b.d).localeCompare(String(a.d)) || b.id - a.id);
const albumDuration = id => T.filter(x => x.al == id).reduce((sum, x) => sum + x.d, 0);
const genres = () => [...new Set(T.map(x => x.g).filter(Boolean))];
const playable = ids => ids.filter(id => canPlay(track(id)));

/**
 * Порядок треков альбома: место, заданное модератором (Track.Position). У треков из прошлых версий
 * места нет (0) — они идут первыми в порядке добавления, а новые встают за ними (сервер даёт им max + 1).
 */
const byAlbumOrder = (a, b) => (a.pos - b.pos) || (a.id - b.id);

/**
 * Треки исполнителя — свои и те, где он приглашён, одним списком по популярности (так их показывает
 * его страница и играет «Слушать»); альбома и плейлиста — в их порядке.
 */
function tracksOf(type, id) {
  if (type == "ar") return artistTracks(id);
  if (type == "al") return T.filter(x => x.al == id).sort(byAlbumOrder).map(x => x.id);
  return (playlist(id) || { tr: [] }).tr;
}

/**
 * Все треки с участием исполнителя: основной он или приглашённый (feat.), по популярности.
 * Трек с несколькими исполнителями есть на странице каждого из них, но в каталоге он один (один ID),
 * поэтому в очереди, волне и радио он не задвоится.
 */
const artistTracks = id => T.filter(x => x.ar == id || featsOf(x).some(f => f.id == id)).sort(byPlays).map(x => x.id);

/** Треки, где исполнитель приглашён (feat.), по популярности. */
const featTracks = id => T.filter(x => x.ar != id && featsOf(x).some(f => f.id == id)).sort(byPlays).map(x => x.id);

/**
 * Ключ песни (как Rec.SongKey на сервере): название без приписок в скобках — «(feat. …)», «(Acoustic)»,
 * «[Remix]», «(Sped Up Version)» — и хвоста « feat. …», без регистра, «ё» и знаков препинания.
 */
function songKey(title) {
  const clean = s => s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const full = String(title || "");
  const core = clean(full.replace(/[(\[][^)\]]*[)\]]/g, " ").replace(/\s(?:feat|ft)\.?\s.*$/i, ""));
  return core || clean(full);
}

/**
 * Одна и та же песня: тот же трек или другая его запись — тот же ключ названия и общий исполнитель
 * (альбомная версия и сингл, трек сборника, ускоренная версия). Волна такие подряд не ставит.
 */
function sameSong(a, b) {
  if (!a || !b) return false;
  if (a.id == b.id) return true;
  if (songKey(a.t) != songKey(b.t)) return false;
  const people = x => [x.ar, ...featsOf(x).map(f => f.id)].filter(Boolean);
  const other = people(b);
  return people(a).some(id => other.includes(id));
}

/* ==========================================================================
   Слои поверх страницы: меню, окна, уведомления
   В полноэкранном режиме браузер показывает только #fs, поэтому слои
   переносятся внутрь него, а при выходе — обратно.
   ========================================================================== */

const LAYERS = ["#menu", "#bd", "#toasts"];

function host(sel) {
  const el = $(sel), parent = document.fullscreenElement || document.body;
  if (el && el.parentNode !== parent) {
    parent.append(el);
    // перенесённый элемент получает стили заново: фиксируем скрытое состояние,
    // иначе первое появление на новом месте обходится без анимации
    void el.offsetWidth;
  }
  return el;
}

/** В полноэкранном плеере режимы, громкость и перемотка видны на самих кнопках — без уведомлений. */
const QUIET_IN_FS = new Set(["shuffle", "repeat", "vol", "seek"]);

/**
 * Всплывающее уведомление. Сообщения одной темы не копятся, а сменяют друг друга:
 * key — тема (перемешивание, повтор, громкость, лайк конкретного альбома…); без key
 * темой считается сам текст, так что одинаковые сообщения тоже не дублируются.
 */
function toast(msg, key = msg) {
  if (QUIET_IN_FS.has(key) && fsOn()) return;
  const box = host("#toasts");
  let el = [...box.children].find(node => node._k === key);
  if (el) {
    clearTimeout(el._t);
    // исчезновение уже запланировано анимацией — перезапускаем только его, без повторного появления
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "to .35s ease 2.6s forwards";
  } else {
    el = document.createElement("div");
    el.className = "t";
    el._k = key;
    box.append(el);
  }
  el.textContent = tMsg(msg);   // тексты сервера приходят по-русски — переводим при показе
  el._t = setTimeout(() => el.remove(), 3000);
}

/** Гостю предлагает войти и возвращает true; вошедшему — false. */
function requireLogin(msg) {
  if (loggedIn()) return false;
  toast(msg || t("Войдите, чтобы выполнить это действие"));
  S.auth = "in";
  showAuth();
  return true;
}


/* ==========================================================================
   Плеер
   ========================================================================== */

const audio = new Audio();
window.__echoAudio = audio;   // защита в index.html не перезагружает страницу, пока играет музыка
audio.preload = "metadata";
audio.volume = S.vol;

/** Идёт загрузка файла: timeupdate ещё не показывает настоящую позицию. */
let loading = false;

const audioSrc = x => x && x.url ? absUrl(x.url) : "";

/** Ставит файл трека в плеер, если он ещё не стоит. false — у трека нет файла. */
function loadAudio(x) {
  const src = audioSrc(x);
  if (!src) {
    audio.removeAttribute("src");
    audio.dataset.src = "";
    return false;
  }
  if (audio.dataset.src !== src) {
    loading = true;
    audio.src = src;
    audio.dataset.src = src;
  }
  return true;
}

/**
 * Включает трек с начала. q — список, из которого его включили (альбом, плейлист…):
 * другой список становится новой очередью. at — позиция в очереди, если она известна
 * (трек может стоять в очереди несколько раз).
 */
function play(id, q, at) {
  const x = track(id);
  if (!x) return;
  if (!canPlay(x)) return toast(t("Для этого трека ещё нет аудиофайла"));
  const list = q && q.length ? playable(q) : null;
  if (list && list.join(",") !== QUEUE.src) newQueue(list, id);
  else placeInQueue(id, at);
  QUEUE.v++;

  rememberPlay(id);
  topUpStream();   // волна: за новым треком сразу встаёт следующий

  noteSkip(id);   // до сброса учёта: прошлый трек мог быть пропущен
  S.cur = id;
  S.pos = 0;
  S.play = true;
  S.pend = null;
  resetListen(id);
  loadAudio(x);
  if (!loading) {
    try { audio.currentTime = 0; } catch { }   // тот же файл — просто с начала
  }
  startAudio();
  ui();
  refreshQueueView();
  prefetchContinuation();
}

function startAudio() {
  const started = audio.play();
  if (!started || !started.catch) return;
  started.catch(e => {
    if (e && (e.name == "AbortError" || e.name == "NotSupportedError")) return;   // сбой загрузки обработает событие error
    S.play = false;
    ui();
    toast(t("Не удалось начать воспроизведение"));
  });
}

function toggle() {
  const x = track(S.cur);
  if (!x) return;
  if (!canPlay(x)) return toast(t("Для этого трека ещё нет аудиофайла"));
  if (audio.paused) {
    loadAudio(x);
    S.play = true;
    startAudio();
  } else {
    audio.pause();
    S.play = false;
  }
  ui();
}

/* ==========================================================================
   Очередь
   QUEUE.list — фактический порядок воспроизведения, QUEUE.pos — позиция
   играющего трека в нём. Один трек может стоять в очереди несколько раз.
   S.q — тот же список без перемешивания: по нему очередь восстанавливается,
   когда перемешивание выключают (правки вносятся в оба списка).

   QUEUE.added — сколько треков сразу за играющим поставил пользователь:
     «Играть следующим»          — сразу за текущим:            1 [7] 6 2 3
     «Добавить в очередь»        — после уже добавленных:       1 6 [7] 2 3
     «Добавить в конец очереди»  — в самый конец:               1 2 3 [7]
   Прозвучавшие треки остаются в очереди — до них можно вернуться.
   ========================================================================== */

const QUEUE = { list: [], pos: 0, added: 0, src: "", v: 0 };   // src — исходный список, v — версия для перерисовки

/** Убирает из arr по одному вхождению каждого id из ids (порядок остальных сохраняется). */
function withoutOnce(arr, ids) {
  const out = arr.slice();
  ids.forEach(id => {
    const i = out.indexOf(id);
    if (i >= 0) out.splice(i, 1);
  });
  return out;
}

/** Собирает очередь из S.q: текущий трек, затем keep, затем остальное (вперемешку, если включено перемешивание). */
function buildQueue(cur, keep = []) {
  if (!S.sh) {
    QUEUE.list = S.q.slice();
    QUEUE.pos = Math.max(0, QUEUE.list.indexOf(cur));
    return;
  }
  const first = S.q.includes(cur) ? [cur] : [];
  QUEUE.list = [...first, ...keep, ...shuffle(withoutOnce(S.q, [...first, ...keep]))];
  QUEUE.pos = 0;
}

/** Новая очередь из списка list (альбом, плейлист…), играть с трека id. Радио и подбор продолжения — от прежней очереди. */
function newQueue(list, id) {
  S.q = list.slice();
  QUEUE.src = list.join(",");
  QUEUE.added = 0;
  buildQueue(id);
  resetContinuation();
  stopStream();
}

/** Очередь ещё не собрана (после загрузки страницы) — берём весь каталог. */
function ensureQueue() {
  if (QUEUE.list.length) return;
  if (!S.q.length) S.q = T.filter(canPlay).map(x => x.id);
  buildQueue(S.cur);
}

/** Переводит позицию очереди на трек id (at — точная позиция, если известна). */
function placeInQueue(id, at) {
  ensureQueue();
  const L = QUEUE.list;
  if (at == null || L[at] !== id) {
    at = L[QUEUE.pos + 1] === id ? QUEUE.pos + 1 : L[QUEUE.pos] === id ? QUEUE.pos : L.indexOf(id);
  }
  if (at < 0) {   // трека в очереди нет — он встаёт сразу за текущим
    at = QUEUE.pos + 1;
    L.splice(at, 0, id);
    S.q.splice(S.q.indexOf(S.cur) + 1, 0, id);
  }
  // шаг вперёд «съедает» один добавленный трек, переход в другое место очереди сбрасывает их счёт
  if (at == QUEUE.pos + 1) QUEUE.added = Math.max(0, QUEUE.added - 1);
  else if (at != QUEUE.pos) QUEUE.added = 0;
  QUEUE.pos = at;
}

/** Перемешивание включили или выключили: добавленные вручную треки остаются сразу за текущим. */
function reorderForShuffle() {
  if (!QUEUE.list.length) return;
  const keep = QUEUE.list.slice(QUEUE.pos + 1, QUEUE.pos + 1 + QUEUE.added);
  if (S.sh) buildQueue(S.cur, keep);
  else {
    QUEUE.list = S.q.slice();
    QUEUE.pos = Math.max(0, QUEUE.list.indexOf(S.cur));
  }
  queueEdited();
}

/** Следующий (dir = 1) или предыдущий (dir = −1) трек; auto — текущий доиграл сам. */
function step(dir, auto) {
  ensureQueue();
  if (!QUEUE.list.length) return toast(t("Нет треков с аудиофайлом"));
  if (dir < 0 && S.pos > 3) return seek(0);   // «назад» после 3 секунд — к началу трека

  let next = QUEUE.pos + dir;
  if (next >= QUEUE.list.length) {
    // очередь кончилась: с повтором — сначала, без повтора — похожими треками (автопродолжение)
    // или, если оно выключено, остановка
    if (!S.rp) return AUTO.on ? continueQueue(auto) : endOfQueue(auto);
    restartQueue();
    next = 0;
  }
  if (next < 0) next = QUEUE.list.length - 1;
  play(QUEUE.list[next], null, next);
}

/** Очередь кончилась и продолжать нечем: доиграла сама — остановка, «вперёд» вручную — снова с начала. */
function endOfQueue(auto) {
  if (auto) return stopAtEnd();
  restartQueue();
  playAt(0);
}

/** Остановка в конце очереди: последний трек остаётся выбранным, с начала. */
function stopAtEnd() {
  audio.pause();
  S.play = false;
  S.pos = 0;
  try { audio.currentTime = 0; } catch { }
  ui();
}

/** Очередь — снова с первого трека (при перемешивании — в новом порядке). */
function restartQueue() {
  if (S.sh && QUEUE.list.length > 2) {
    const last = S.cur;
    QUEUE.list = shuffle(S.q.slice());
    if (QUEUE.list[0] == last) QUEUE.list.push(QUEUE.list.shift());   // только что звучавший трек не повторяется сразу
  }
  QUEUE.pos = -1;
  QUEUE.added = 0;
}

/** Включает трек на позиции i очереди. */
const playAt = i => play(QUEUE.list[i], null, i);

/** Добавляет треки в очередь; mode — next | queue | end, label — название трека или альбома для уведомления. */
function enqueue(ids, mode, label) {
  ensureQueue();
  // без дублей: играющий трек не добавляется, а уже стоящие впереди переезжают на новое место
  const list = [...new Set(playable(ids.map(Number)))].filter(id => id != S.cur);
  if (!list.length) return toast(ids.length == 1 && ids[0] == S.cur ? t("Этот трек сейчас играет") : t("Нет треков с аудиофайлом"));
  const before = QUEUE.list.join(",");
  for (let i = QUEUE.list.length - 1; i > QUEUE.pos; i--) {
    if (!list.includes(QUEUE.list[i])) continue;
    if (i <= QUEUE.pos + QUEUE.added) QUEUE.added--;
    QUEUE.list.splice(i, 1);
  }
  const cur = S.q.indexOf(S.cur);
  S.q = [...S.q.slice(0, cur + 1), ...S.q.slice(cur + 1).filter(id => !list.includes(id))];
  const offset = mode == "queue" ? QUEUE.added : 0;
  QUEUE.list.splice(mode == "end" ? QUEUE.list.length : QUEUE.pos + 1 + offset, 0, ...list);
  // в списке без перемешивания — на то же место относительно текущего трека
  S.q.splice(mode == "end" || cur < 0 ? S.q.length : cur + 1 + offset, 0, ...list);
  if (mode != "end") QUEUE.added += list.length;
  queueEdited();
  const name = `«${label || track(list[0]).t}»`;
  if (QUEUE.list.join(",") == before) return toast(`${name} ${t("уже стоит в очереди на этом месте")}`, "queue");
  toast({ next: `${name} ${t("заиграет следующим")}`, queue: `${name} ${t("добавлен в очередь")}`, end: `${name} ${t("добавлен в конец очереди")}` }[mode], "queue");
}

/** Убирает из очереди трек на позиции i (играющий убрать нельзя). */
function dequeueAt(i) {
  if (i == QUEUE.pos || i < 0 || i >= QUEUE.list.length) return;
  const [id] = QUEUE.list.splice(i, 1);
  if (i < QUEUE.pos) QUEUE.pos--;
  else if (i <= QUEUE.pos + QUEUE.added) QUEUE.added--;
  S.q = withoutOnce(S.q, [id]);
  queueEdited();
}

/** Переставляет трек очереди с позиции from на позицию to. */
function moveInQueue(from, to) {
  const L = QUEUE.list, pos = QUEUE.pos;
  if (from == to || from < 0 || to < 0 || from >= L.length || to >= L.length) return;
  const inBlock = i => i > QUEUE.pos && i <= QUEUE.pos + QUEUE.added;
  const wasAdded = inBlock(from);
  const [id] = L.splice(from, 1);
  L.splice(to, 0, id);
  // позиция играющего трека следует за ним
  if (from == pos) QUEUE.pos = to;
  else if (from < pos && to >= pos) QUEUE.pos--;
  else if (from > pos && to <= pos) QUEUE.pos++;
  if (wasAdded && !inBlock(to)) QUEUE.added--;
  else if (!wasAdded && from != pos && to > QUEUE.pos && to <= QUEUE.pos + QUEUE.added) QUEUE.added++;
  if (!S.sh) S.q = L.slice();
  queueEdited();
}

/** Убирает всё, что стоит после играющего трека. */
function clearUpcoming() {
  QUEUE.list = QUEUE.list.slice(0, QUEUE.pos + 1);
  QUEUE.added = 0;
  S.q = QUEUE.list.slice();
  queueEdited();
}

/** После любой правки очереди: версия, плеер, экран очереди и подбор продолжения. */
function queueEdited() {
  topUpStream();
  QUEUE.v++;
  ui();
  refreshQueueView();
  prefetchContinuation();
}


/* ==========================================================================
   Автопродолжение и радио
   Очередь доиграла (без повтора) — музыка не останавливается: сервер подбирает
   треки, похожие на последние в очереди (GET /recommendations/next), и они встают
   в её конец. Подбор запрашивается заранее, когда до конца остаётся AUTO_AHEAD
   треков: переход бесшовный, а под очередью видно, что зазвучит дальше.
   Радио по треку или исполнителю — новая очередь с закреплённой «затравкой»:
   продолжение подбирается к исходному треку (исполнителю), и радио не уходит в сторону.
   Волна — радио или очередь, которая уже продолжается сама: подобранное не вываливается
   в очередь целиком, а ждёт в запасе (AUTO.buf), и после играющего всегда стоит ровно один
   следующий трек. Запас пополняется заранее, когда в нём остаётся меньше STREAM_LOW.
   ========================================================================== */

const AUTO_AHEAD = 3;       // за сколько треков до конца очереди подбирать продолжение
const AUTO_BATCH = 15;      // треков в одной порции продолжения
const RADIO_BATCH = 25;     // треков в начале радио
const AUTO_SEEDS = 5;       // последних треков очереди — затравка продолжения
const AUTO_EXCLUDE = 300;   // недавних треков, которые не предлагать снова
const AUTO_PREVIEW = 5;     // сколько треков продолжения показывать под очередью
const STREAM_LOW = 4;       // в запасе волны меньше треков — подбираем ещё

const AUTO = {
  on: (() => { try { return localStorage.getItem("echo.autoplay") != "0"; } catch { return true; } })(),
  next: [],        // подобранное продолжение — ещё не в очереди
  key: "",         // для какого состояния очереди оно подобрано (autoKey)
  pending: null,   // идущий запрос — Promise со списком ID
  busy: false,     // очередь прямо сейчас продолжается: повторное «вперёд» ждёт
  radio: null,     // { kind: "tr" | "ar", id } — очередь сейчас радио
  stream: false,   // очередь — волна (радио или автопродолжение): треки встают по одному
  buf: [],         // запас волны — подобранные треки, ещё не вставшие в очередь
  filling: null    // идущий запрос пополнения запаса — Promise
};

/** Автопродолжение действует: включено и не мешает повтор (с ним очередь играет по кругу). */
const autoActive = () => AUTO.on && !S.rp;

/** Волна сейчас продолжается: режим включён и автопродолжению ничто не мешает. */
const streamActive = () => AUTO.stream && autoActive();

/** Новая очередь — волна кончилась: запас и радио забываются. */
function stopStream() {
  AUTO.radio = null;
  AUTO.stream = false;
  AUTO.buf = [];
  AUTO.filling = null;
}

/**
 * Очередь становится волной: first — трек, который сейчас встанет в очередь, rest — запас.
 * Следующий трек из запаса подставит topUpStream при отрисовке.
 */
function beginStream(rest) {
  AUTO.stream = true;
  AUTO.buf = rest.slice();
  AUTO.filling = null;
  resetContinuation();   // предпросмотр продолжения под очередью волне не нужен
}

/**
 * Держит после играющего ровно один трек волны: берёт его из запаса и, если запас
 * подходит к концу, подбирает ещё. Возвращает true, если очередь изменилась.
 * Та же песня, что последняя в очереди (тот же трек или другая его запись — sameSong), из запаса
 * отбрасывается: подряд одно и то же волна не играет.
 */
function topUpStream() {
  if (!streamActive() || !QUEUE.list.length) return false;
  let added = false;
  while (QUEUE.list.length - 1 - QUEUE.pos < 1 && AUTO.buf.length) {
    const id = AUTO.buf.shift();
    if (sameSong(track(QUEUE.list[QUEUE.list.length - 1]), track(id))) continue;
    QUEUE.list.push(id);
    S.q.push(id);
    added = true;
  }
  if (AUTO.buf.length < STREAM_LOW) fillStream();
  return added;
}

/** Подбирает треки в запас волны — не больше одного запроса за раз. */
function fillStream() {
  if (AUTO.filling) return;
  const exclude = [...new Set([...AUTO.buf, ...autoExclude()])].slice(0, AUTO_EXCLUDE);
  const pending = AUTO.filling = fetchContinuation(autoQuery(), AUTO_BATCH, exclude);
  pending.then(ids => {
    if (AUTO.filling !== pending) return;   // пока ждали, включили другую очередь
    AUTO.filling = null;
    const fresh = ids.filter(id => !AUTO.buf.includes(id) && !QUEUE.list.includes(id));
    if (!fresh.length) return;              // подобрать нечего — не повторяем запрос по кругу
    AUTO.buf.push(...fresh);
    // очередь дошла до конца, пока ждали: следующий трек встаёт сразу
    if (QUEUE.list.length - 1 - QUEUE.pos < 1) queueEdited();
  });
}

/**
 * Затравка подбора: последние треки очереди, самый свежий — первым. У радио по треку первым
 * всегда идёт его трек, у радио по исполнителю — сам исполнитель: так радио не уходит в сторону.
 */
function autoQuery() {
  const tail = [...new Set(QUEUE.list.slice(-AUTO_SEEDS * 2).reverse())];
  const radio = AUTO.radio;
  if (radio && radio.kind == "tr") return { seed: [radio.id, ...tail.filter(id => id != radio.id).slice(0, 3)], artist: null };
  if (radio && radio.kind == "ar") return { seed: tail.slice(0, 3), artist: radio.id };
  return { seed: tail.slice(0, AUTO_SEEDS), artist: null };
}

/** Для какого состояния очереди подобрано продолжение: очередь изменилась — подбор устарел. */
function autoKey() {
  const query = autoQuery();
  return `${query.seed.join(",")}|${query.artist || ""}|${QUEUE.list.length}`;
}

/** Недавнее, что не стоит предлагать снова, свежее — первым: играющий, оставшиеся в очереди, история, прозвучавшие. */
function autoExclude() {
  const played = QUEUE.list.slice(0, QUEUE.pos).reverse();
  const upcoming = QUEUE.list.slice(QUEUE.pos + 1);
  return [...new Set([S.cur, ...upcoming, ...S.hist, ...played])].filter(Boolean).slice(0, AUTO_EXCLUDE);
}

/**
 * Запрос подбора к серверу. Возвращает ID треков, которые можно включить; при любой ошибке —
 * пустой список: без продолжения очередь просто заканчивается, как раньше.
 */
async function fetchContinuation(query, count, exclude) {
  const params = new URLSearchParams({ count, tz: -new Date().getTimezoneOffset() });
  if (query.seed.length) params.set("seed", query.seed.join(","));
  if (query.artist) params.set("artist", query.artist);
  if (exclude.length) params.set("exclude", exclude.join(","));
  try {
    const r = await api("/recommendations/next?" + params);
    return playable((r && r.tracks) || []);
  } catch {
    return [];
  }
}

/** Подобранное продолжение больше не годится (новая очередь, переключатель): подбор начнётся заново. */
function resetContinuation() {
  AUTO.next = [];
  AUTO.key = "";
  AUTO.pending = null;
}

/** Подбирает продолжение заранее, когда до конца очереди остаётся несколько треков. */
function prefetchContinuation() {
  if (!autoActive() || AUTO.stream || !S.ready || QUEUE.list.length - 1 - QUEUE.pos > AUTO_AHEAD) return;
  const key = autoKey();
  if (AUTO.key == key) return;   // для этой очереди уже подобрано или подбирается
  AUTO.key = key;
  AUTO.next = [];
  const pending = AUTO.pending = fetchContinuation(autoQuery(), AUTO_BATCH, autoExclude());
  pending.then(ids => {
    if (AUTO.pending !== pending) return;   // пока ждали, очередь сменилась — ответ уже не нужен
    AUTO.pending = null;
    AUTO.next = ids;
    refreshAutoView();
  });
}

/**
 * Очередь кончилась, а автопродолжение включено: очередь становится волной — в конец встаёт первый
 * подобранный трек (заранее или сейчас), остальные ждут в запасе, и музыка играет дальше.
 * Не вышло (нет связи, нечего предложить) — как без автопродолжения.
 */
async function continueQueue(auto) {
  if (AUTO.busy) return;
  AUTO.busy = true;
  const version = QUEUE.v;
  // та же песня, что только что доиграла, продолжение не начинает (см. sameSong)
  const fresh = ids => ids.filter(id => !sameSong(track(QUEUE.list[QUEUE.list.length - 1]), track(id)));
  try {
    let ids = fresh(AUTO.stream ? AUTO.buf.splice(0)
      : AUTO.key == autoKey() ? (AUTO.pending ? await AUTO.pending : AUTO.next) : []);
    if (!ids.length) ids = fresh(await fetchContinuation(autoQuery(), AUTO_BATCH, autoExclude()));
    if (QUEUE.v != version) return;   // пока ждали ответа, включили что-то другое
    if (!ids.length) return endOfQueue(auto);
    startStreamAt(ids, 0);
  } finally {
    AUTO.busy = false;
  }
}

/** Волна из подобранного ids: трек i встаёт в конец очереди и играет, остальные — в запас. */
function startStreamAt(ids, i) {
  const at = QUEUE.list.length;
  beginStream(ids.filter((_, k) => k != i));
  QUEUE.list.push(ids[i]);
  S.q.push(ids[i]);
  playAt(at);   // play подставит следующий трек из запаса и перерисует очередь
}

/** Название радио для подписи: трек или исполнитель. */
const radioName = radio => radio.kind == "tr" ? (track(radio.id) || {}).t || "" : artist(radio.id).n;

/**
 * Радио по треку ("tr" + id) или исполнителю ("ar" + id): новая очередь из похожих треков с закреплённой
 * затравкой — она не кончается и звучит похоже на исходный трек или исполнителя. Недавно звучавшее
 * в начало радио не попадает, чтобы оно не повторяло то, что только что слушали.
 */
async function startRadio(value) {
  const kind = String(value).slice(0, 2), id = +String(value).slice(2);
  const seedTrack = kind == "tr" ? track(id) : null;
  if (kind == "tr" && !canPlay(seedTrack)) return toast(t("Для этого трека ещё нет аудиофайла"));
  // скрытое из рекомендаций сервер для этого человека не видит — подобрать по нему нечего
  if (seedTrack ? isDisliked(seedTrack) : S.noAr.has(id)) return toast(t("Это скрыто из ваших рекомендаций, поэтому радио не подобрать. Вернуть можно в меню «⋯»."), "radio");
  toast(t("Подбираем радио…"), "radio");

  const query = seedTrack ? { seed: [id], artist: null } : { seed: [], artist: id };
  const exclude = [...new Set([...(seedTrack ? [id] : []), ...S.hist.slice(0, 10)])];
  const ids = await fetchContinuation(query, RADIO_BATCH, exclude);
  const list = seedTrack ? [id, ...ids.filter(x => x != id)] : ids;
  if (!list.length) return toast(t("Не удалось подобрать радио"), "radio");

  const radio = { kind, id };
  QUEUE.src = "";               // радио — всегда новая очередь, даже из того же трека
  play(list[0], [list[0]]);     // новая очередь сбрасывает прежнее радио и волну
  AUTO.radio = radio;
  beginStream(list.slice(1));   // остальное подобранное — запас волны
  queueEdited();                // следующий трек встаёт за играющим
  toast(t("Радио «{name}»", { name: radioName(radio) }), "radio");
}

function seek(sec) {
  const x = track(S.cur);
  if (!x) return;
  const dur = x.d || audio.duration || 0;
  sec = Math.max(0, Math.min(sec, dur ? dur - .05 : sec));
  S.pos = sec;
  LISTEN.last = null;   // перемотка не идёт в зачёт прослушивания
  if (canPlay(x)) {
    loadAudio(x);
    if (audio.readyState >= 1) {
      try { audio.currentTime = sec; } catch { }
    } else S.pend = sec;   // применится в loadedmetadata
  }
  tickUi();
}

const seekTo = ratio => seek(ratio * ((track(S.cur) || {}).d || 0));

/** Повтор трека пошёл на новый круг (браузер сам перематывает в начало). */
const loopRestarted = () => audio.loop && audio.currentTime < 1 && S.pos > 2;

/**
 * Длительность из самого файла точнее, чем значение в базе. Если в базе её не было (0 —
 * браузер не смог определить её при добавлении трека), сообщаем серверу, чтобы она сохранилась.
 */
function syncDuration() {
  const x = track(S.cur), sec = audio.duration;
  if (!x || !isFinite(sec) || sec <= 0) return;
  const wasUnknown = !x.d;
  x.d = sec;
  if (!wasUnknown) return;
  api(`/tracks/${x.id}/duration`, { method: "POST", body: { duration: Math.round(sec) } }).catch(() => { });
  rerender();   // в списках треков вместо 0:00 появится длительность
  ui();
}

// OGG/WebM: настоящая длительность может прийти позже метаданных
audio.addEventListener("durationchange", syncDuration);

audio.addEventListener("loadedmetadata", () => {
  loading = false;
  syncDuration();
  if (S.pend != null) {
    try { audio.currentTime = S.pend; } catch { }
    S.pend = null;
  }
  tickUi();
});

audio.addEventListener("timeupdate", () => {
  if (loopRestarted()) resetListen(S.cur);
  if (loading || audio.seeking) return;
  S.pos = audio.currentTime;
  tickUi();
  trackListen();
});

// Повтор трека делает сам браузер (audio.loop), а ended при повторе — запасной путь
audio.addEventListener("ended", () => {
  if (S.rp != 2) return step(1, true);
  const x = track(S.cur);
  resetListen(S.cur);
  try { audio.currentTime = 0; } catch { }
  if (audio.currentTime > .5 && x) {   // перемотка не удалась — загружаем файл заново
    audio.dataset.src = "";
    loadAudio(x);
  }
  startAudio();
});

audio.addEventListener("seeked", () => { if (loopRestarted()) resetListen(S.cur); });

audio.addEventListener("pause", () => {
  if (audio.ended || loading || !S.play) return;
  S.play = false;
  ui();
});

audio.addEventListener("playing", () => {
  loading = false;
  if (S.play) return;
  S.play = true;
  ui();
});

audio.addEventListener("error", () => {
  if (!audio.getAttribute("src")) return;   // src сняли сами — это не ошибка
  loading = false;
  S.play = false;
  ui();
  toast(t("Не удалось воспроизвести файл. Проверьте ссылку на аудио и формат."));
});

/** Системные элементы управления: медиаклавиши, экран блокировки, шторка уведомлений. */
function updateMediaSession() {
  const x = track(S.cur);
  if (!("mediaSession" in navigator) || !x) return;
  try {
    const a = album(x.al), img = a.img ? absUrl(a.img) : "";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: x.t,
      artist: artistLine(x),
      album: a.n,
      artwork: img ? [{ src: img, sizes: "512x512" }] : []
    });
  } catch { }
}

if ("mediaSession" in navigator) {
  const handle = (action, fn) => {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { }
  };
  handle("play", () => { if (audio.paused) toggle(); });
  handle("pause", () => { if (!audio.paused) toggle(); });
  handle("previoustrack", () => step(-1));
  handle("nexttrack", () => step(1));
  handle("seekto", d => seek(d.seekTime || 0));
}


/* ==========================================================================
   Учёт прослушиваний
   Прослушивание засчитывается, когда реально прозвучало больше 67% трека
   (перемотка не в счёт); каждый круг повтора — новое прослушивание.
   Гостей сервер различает по случайному идентификатору из localStorage.
   ========================================================================== */

let guestKey = "";

function guestId() {
  if (guestKey) return guestKey;
  try { guestKey = localStorage.getItem("echo.guest") || ""; } catch { }
  if (!/^[A-Za-z0-9-]{16,64}$/.test(guestKey)) newGuestId();
  return guestKey;
}

/**
 * Новый идентификатор гостя. Нужен при выходе из аккаунта: прежний идентификатор привязан
 * к аккаунту, и следующий человек за этим компьютером получал бы чужие подборки.
 */
function newGuestId() {
  const part = () => Math.random().toString(16).slice(2, 12);
  guestKey = window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(16) + "-" + part() + "-" + part();
  try { localStorage.setItem("echo.guest", guestKey); } catch { }
}

/** Текущее прослушивание: трек, накопленное время, прошлая отметка, отправлено ли, билет (Promise). */
const LISTEN = { id: null, acc: 0, last: null, sent: false, ticket: null };

/**
 * Билет на прослушивание. Сервер выдаёт его при старте трека и засчитывает
 * прослушивание только по нему — так счётчики не накрутить прямыми запросами.
 * Запрос уходит сразу, а ответ ждёт countListen.
 */
async function requestTicket(id) {
  try {
    const r = await api(`/tracks/${id}/play`, { method: "POST", headers: { "X-Guest-Id": guestId() } });
    return (r && r.ticket) || "";
  } catch {
    return "";
  }
}

/**
 * Пропуск: человек сам переключился на другой трек, когда текущий звучал, но не был дослушан
 * (прослушивание ещё не засчитано). Сервер записывает его по тому же билету — так рекомендации
 * узнают, что этот трек сейчас «не заходит». Короткое касание (меньше 2 с) пропуском не считаем.
 */
async function noteSkip(nextId) {
  const prev = LISTEN.id;
  if (!prev || prev == nextId || LISTEN.sent || !S.play || LISTEN.acc < 2 || audio.ended) return;
  const x = track(prev);
  if (x && x.d && LISTEN.acc >= x.d * .67) return;   // по сути дослушан — это не пропуск
  const seconds = Math.round(LISTEN.acc), ticketPromise = LISTEN.ticket;
  try {
    const ticket = await ticketPromise;
    if (ticket) await api(`/tracks/${prev}/skip`, { method: "POST", headers: { "X-Guest-Id": guestId() }, body: { ticket, seconds } });
  } catch {
    // учёт пропусков не должен мешать музыке
  }
}

function resetListen(id) {
  LISTEN.id = id;
  LISTEN.acc = 0;
  LISTEN.last = null;
  LISTEN.sent = false;
  LISTEN.ticket = requestTicket(id);
}

/** На каждый timeupdate: копит время, которое трек реально звучал. */
function trackListen() {
  const x = track(S.cur);
  if (!x || LISTEN.id !== x.id || LISTEN.sent) return;
  const time = audio.currentTime;
  if (LISTEN.last !== null) {
    const dt = time - LISTEN.last;
    if (dt > 0 && dt < 1.5) LISTEN.acc += dt;   // обычный ход воспроизведения; скачки перемотки не копим
  }
  LISTEN.last = time;
  const threshold = (x.d || audio.duration || 0) * 0.67;
  if (threshold > 0 && LISTEN.acc > threshold) {
    LISTEN.sent = true;
    countListen(x.id, LISTEN.ticket);
  }
}

async function countListen(id, ticketPromise) {
  try {
    const ticket = await ticketPromise;
    if (!ticket) return;
    const r = await api(`/tracks/${id}/listen`, { method: "POST", headers: { "X-Guest-Id": guestId() }, body: { ticket } });
    if (!r || !r.counted) return;
    const x = track(id);
    if (x) x.pc = r.playCount;
    // счётчики основного исполнителя и приглашённых из каталога — им прослушивание тоже засчитано
    [{ artistId: r.artistId, monthlyListeners: r.monthlyListeners }, ...(r.featured || [])].forEach(f => {
      const a = AR.find(y => y.id == f.artistId);
      if (!a) return;
      a.ml = f.monthlyListeners;
      a.wk = (a.wk || 0) + 1;
    });
    paintStats();
  } catch {
    // учёт прослушиваний не должен мешать музыке
  }
}

/** Обновляет подписи «N слушателей в месяц» без перерисовки страницы. */
function paintStats() {
  $$("[data-ml]").forEach(el => { el.textContent = fmtListeners(artist(el.dataset.ml).ml); });
}

let statsAt = 0;

/** Свежие счётчики (их меняют и другие слушатели) — не чаще раза в 15 секунд. */
async function refreshStats() {
  if (Date.now() - statsAt < 15000 || !S.ready) return;
  statsAt = Date.now();
  try {
    const [tracks, artists] = await Promise.all([api("/tracks"), api("/artists")]);
    let changed = false;
    tracks.forEach(row => {
      const x = track(row.trackID), pc = +row.playCount || 0;
      if (x && x.pc !== pc) {
        x.pc = pc;
        changed = true;
      }
    });
    artists.forEach(a => {
      const x = AR.find(y => y.id == a.artistID), wk = a.weeklyPlays || 0;
      if (x && (x.ml !== a.monthlyListeners || x.wk !== wk)) {
        x.ml = a.monthlyListeners;
        x.wk = wk;
        changed = true;
      }
    });
    if (!changed) return;
    paintStats();
    if (onView("home", "artist")) render();
  } catch { }
}


/* ==========================================================================
   Интерфейс плеера
   ========================================================================== */

const fsOn = () => document.body.classList.contains("fs-on");

/** Картинка в CSS-переменной --img; cls — класс «картинка есть». */
function setCover(el, img, cls = "im") {
  if (!el) return;
  el.classList.toggle(cls, !!img);
  if (img) el.style.setProperty("--img", cssUrl(img)); else el.style.removeProperty("--img");
}

/** Прогресс и время. Вызывается на каждый timeupdate, поэтому только точечные правки DOM. */
function tickUi() {
  const x = track(S.cur);
  if (!x) return;
  const p = Math.min(1, S.pos / (x.d || 1)), width = p * 100 + "%";
  document.documentElement.style.setProperty("--p", String(p));
  $("#t1").textContent = fmtTime(S.pos);
  $("#t2").textContent = fmtTime(x.d);
  $("#fl").style.width = width;

  for (const id of ["#npd", "#fsd"]) {
    const dur = $(id);
    if (dur) dur.textContent = fmtTime(x.d);
  }
  for (const [fill, pos] of [["#qf", "#qp"]]) {   // плеер во вкладке очереди
    const el = $(fill);
    if (el) {
      el.style.width = width;
      $(pos).textContent = fmtTime(S.pos);
      $("#qd").textContent = fmtTime(x.d);
    }
  }
  const stageFill = $("#sf");
  if (stageFill) {
    stageFill.style.width = width;
    $("#sp").textContent = fmtTime(S.pos);
  }
  const fsFill = fsOn() && $("#fsf");
  if (fsFill) {
    fsFill.style.width = width;
    $("#fsp").textContent = fmtTime(S.pos);
  }

  if ("mediaSession" in navigator && navigator.mediaSession.setPositionState && x.d && isFinite(x.d)) {
    try { navigator.mediaSession.setPositionState({ duration: x.d, position: Math.min(S.pos, x.d), playbackRate: 1 }); } catch { }
  }
}

/** Приводит весь интерфейс плеера в соответствие с состоянием: трек, пауза, лайки, режимы. */
function ui() {
  const x = track(S.cur), bar = $("#player");
  if (!x) {
    bar.hidden = true;
    document.body.classList.remove("playing");
    return;
  }
  bar.hidden = false;
  try { localStorage.setItem("echo.cur", S.cur); } catch { }

  // блок «Сейчас играет» перерисовывается только при смене трека (или каталога): правки очереди
  // его не касаются — иначе подписи заново «въезжали» бы при каждом добавлении в очередь
  const npKey = S.cur + "|" + T.length;
  if (S.np !== npKey) {
    S.np = npKey;
    renderNowPlaying();
    updateMediaSession();
  }

  // страница окрашивается в цвет играющего альбома
  const pair = trackPair(x.id), root = document.documentElement.style;
  root.setProperty("--a", pair[0]);
  root.setProperty("--b", pair[1]);
  if (String(S.ac) != String(pair)) {
    try { localStorage.setItem("echo.ac", JSON.stringify(pair)); } catch { }   // при следующем открытии — сразу этот цвет
  }
  S.ac = pair;
  paintAccent(pair);
  spinTo(S.play ? 1 : 0);

  $("#pt").textContent = x.t;
  $("#pa").innerHTML = artistLinks(x);
  const barCover = $(".alb-cv");
  if (barCover) {
    barCover.dataset.p = coverPattern(x.al);
    setCover(barCover, sized(trackCover(x), 128));
  }
  if (fsOn() && S.fk !== S.cur) {
    S.fk = S.cur;
    fsUpdate();
  }
  document.title = (S.play ? "▶ " : "") + x.t + " · " + artistLine(x);

  audio.loop = S.rp == 2;
  $$("[data-a=shuf]").forEach(b => {
    b.classList.toggle("on", !!S.sh);
    b.title = S.sh ? t("Перемешивание включено") : t("Перемешать");
  });
  $$("[data-a=rpt]").forEach(b => {
    b.classList.toggle("on", S.rp > 0);
    b.classList.toggle("one", S.rp == 2);
    b.title = [t("Повтор выключен"), t("Повтор очереди"), t("Повтор трека")][S.rp];
  });
  $$("[data-a=queue]").forEach(b => b.classList.toggle("on", onView("queue")));
  bar.classList.toggle("playing", S.play);
  document.body.classList.toggle("playing", S.play);
  $$(".tr").forEach(el => el.classList.toggle("on", el.dataset.play == S.cur));
  syncListenButtons();
  $$("[data-like],#ph").forEach(el => el.classList.toggle("on", loggedIn() && S.liked.has(+(el.dataset.like || S.cur))));
  tickUi();
}


/* ==========================================================================
   Шаблоны: треки, сетки, карточки
   ========================================================================== */

function trackThumb(id) {
  const img = trackCover(track(id));
  return `<i class="dot${img ? " im" : ""}"${styleAttr(coverStyle(trackPair(id), img, 96))}></i>`;
}

/**
 * Строка трека. o.rm — свой плейлист (в меню трека — «Убрать из плейлиста»), o.sort — строки можно
 * перетаскивать (значение — что сортируем, см. SORT_HANDLERS), o.nc — без обложки (страница альбома).
 */
function trackRow(id, i, o = {}) {
  const x = track(id);
  if (!x) return "";
  const cls = "tr" + (o.rm ? " rm" : "") + (o.nc ? " nc" : "") + (id == S.cur ? " on" : "") + (canPlay(x) ? "" : " na");
  return `<li class="${cls}" data-play="${id}"${o.sort ? ` data-sort-i="${i}"` : ""}>` +
    `<span class="num"><em>${i + 1}</em><span class="eq"><s></s><s></s><s></s></span></span>${o.nc ? "" : trackThumb(id)}` +
    `<span class="nm"><b>${esc(x.t)}</b><small>${artistLinks(x)}</small></span><span class="tm">${fmtTime(x.d)}</span>` +
    `<button class="ic lk" data-like="${id}" aria-label="${t("В избранное")}">${icon("heart")}</button>` +
    `<button class="ic mn" data-menu="${id}" data-rm="${o.rm ? 1 : ""}" aria-label="${t("Меню трека")}">${icon("dots")}</button></li>`;
}

/** Кнопка «Показать ещё N» / «Свернуть» под списком; key — ключ раскрытия в S.ex. */
const moreButton = (key, n, open) =>
  `<button class="more" data-a="more" data-id="${key}" data-n="${n}">${open ? t("Свернуть") : t("Показать ещё ") + n}</button>`;

/**
 * Список треков. С o.k и o.lim сразу видны первые lim строк, остальные лежат
 * в сворачиваемом блоке. Очередь воспроизведения (data-ids) — весь список.
 */
function trackList(ids, o = {}) {
  const lim = o.k && o.lim && ids.length > o.lim ? o.lim : 0, open = lim && S.ex[o.k];
  const head = lim ? ids.slice(0, lim) : ids, rest = lim ? ids.slice(lim) : [], all = ids.join(",");
  const rows = (part, from) => part.map((id, i) => trackRow(id, from + i, o)).join("");
  return `<ul data-ids="${all}"${o.sort ? ` data-sort="${o.sort}"` : ""}>${rows(head, 0) || t('<li class="empty">Здесь пока нет треков.</li>')}</ul>` +
    (rest.length ? `<div class="xwrap${open ? " open" : ""}" data-xk="${o.k}"><ul data-ids="${all}">${rows(rest, lim)}</ul></div>` : "") +
    (lim ? moreButton(o.k, rest.length, open) : "");
}

/**
 * Сетка карточек в один ряд; остальные ряды раскрываются кнопкой.
 * rows — сколько рядов видно в раскрытом виде (по умолчанию все),
 * step — сколько карточек считать рядом (у мозаики жанров ряд — блок плиток).
 * Кнопка скрыта, пока foldInit не выяснит, что раскрывать есть что.
 */
const foldGrid = (key, html, cls, rows, step) =>
  `<div class="grid fold${cls ? " " + cls : ""}${S.ex[key] ? " open" : ""}" data-fold="${key}"${rows ? ` data-rows="${rows}"` : ""}${step ? ` data-step="${step}"` : ""}>${html}</div>` +
  `<button class="more" data-a="fold" data-id="${key}" hidden>${S.ex[key] ? t("Свернуть") : t("Показать ещё")}</button>`;

const foldCols = grid => +grid.dataset.step || getComputedStyle(grid).gridTemplateColumns.split(" ").length;
const foldCap = (grid, cols) => +grid.dataset.rows ? cols * +grid.dataset.rows : Infinity;
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Раскладывает свёрнутые сетки после отрисовки и при изменении ширины окна.
 * Лишние ряды скрываются классами, а не обрезкой overflow: тени и
 * выезжающая пластинка у карточек первого ряда не должны обрезаться.
 */
function foldInit() {
  $$("#mn [data-fold]").forEach(grid => {
    const btn = grid.nextElementSibling;
    if (!btn || !btn.classList.contains("more") || grid._busy) return;
    const kids = [...grid.children], open = grid.classList.contains("open");
    kids.forEach(c => c.classList.remove("fh", "fx"));
    const cols = foldCols(grid), cap = foldCap(grid, cols);
    kids.slice(cap).forEach(c => c.classList.add("fx"));                    // сверх лимита рядов — не показываются
    if (!open) kids.slice(cols, cap).forEach(c => c.classList.add("fh"));   // свёрнуто — только первый ряд
    btn.hidden = Math.min(kids.length, cap) <= cols;
    btn.textContent = open ? t("Свернуть") : t("Показать ещё");
  });
}

/** Меняет подпись кнопки с мягким появлением. */
function swapText(btn, text) {
  btn.textContent = text;
  restartAnimation(btn, "swap");
}

/**
 * Запускает переход высоты (стартовая высота уже выставлена и применена).
 * done вызывается один раз — по transitionend или по таймауту-страховке,
 * если переход не начался (например, высота не изменилась).
 */
function runHeightTransition(el, to, transition, sec, done) {
  el.style.transition = transition;
  el.style.height = to + "px";
  let finished = false;
  const onEnd = ev => { if (ev.target === el && ev.propertyName === "height") finish(); };
  const finish = () => {
    if (finished) return;
    finished = true;
    el.removeEventListener("transitionend", onEnd);
    el.style.height = "";
    el.style.transition = "";
    done();
    el._busy = false;
  };
  el.addEventListener("transitionend", onEnd);
  setTimeout(finish, sec * 1000 + 250);
}

/** Плавная смена высоты сетки при раскрытии и сворачивании рядов. */
function slideHeight(el, from, to, done = () => { }) {
  el.classList.add("anim");
  el.style.height = from + "px";
  void el.offsetHeight;
  const sec = foldSeconds(to - from);
  runHeightTransition(el, to, `height ${sec}s ${FOLD_EASE}`, sec, () => {
    el.classList.remove("anim");
    done();
  });
}

/** Карточка в сетке: type — ar | al | pl; sub — подпись текстом, subHtml — готовой разметкой. */
function card({ type, id, name, sub = "", subHtml = "", pair, img, round = false, cls = "" }) {
  const st = listenState(tracksOf(type, id));
  return `<div class="card${round ? " round" : ""}${cls ? " " + cls : ""}" tabindex="0" role="button" data-a="open" data-t="${type}" data-id="${id}">` +
    `<div class="cv${img ? " im" : ""}" data-p="${coverPattern(id)}"${styleAttr(coverStyle(pair, img, 480))}>` +
    `<button class="pb lsn" data-a="playc" data-t="${type}" data-id="${id}"${listenAttrs(st)} aria-label="${t(LISTEN_LABEL[st])}">` +
    `${icon(st == "on" ? "pause" : "play")}</button></div>` +
    `<b>${esc(name)}</b>${subHtml || sub ? `<small>${subHtml || esc(sub)}</small>` : ""}</div>`;
}

/** Исполнитель: круглый аватар, имя по центру в две строки. */
const artistCard = a => card({ type: "ar", id: a.id, name: a.n, pair: a.c, img: a.pic, round: true, cls: "ar" });

const albumCard = a => card({
  type: "al", id: a.id, name: a.n, pair: a.c, img: a.img,
  subHtml: `<span class="s1">${esc(artist(a.ar).n)}</span>${a.y ? `<span class="s2"> · ${a.y}</span>` : ""}`
});

const playlistCard = p => card({
  type: "pl", id: p.id, name: p.n, pair: playlistPair(p), img: playlistCover(p),
  sub: p.o + (p.h ? t(" · скрыт") : ""), cls: p.h ? "blk" : ""
});

function avatarHtml(url, name) {
  return url
    ? `<span class="av im"><img src="${esc(absUrl(url))}" alt=""></span>`
    : `<span class="av">${esc((name || "?")[0] || "?").toUpperCase()}</span>`;
}

/** Обложка или аватар открываются на весь экран по нажатию. */
const zoomAttr = img => img ? ` data-a="zoom" data-src="${esc(img)}" role="button" tabindex="0" title="${t("Открыть на весь экран")}"` : "";

/** Длинные названия набираются мельче, чтобы заголовок не ломал страницу. */
const titleSize = name => String(name).length > 70 ? "lt2" : String(name).length > 30 ? "lt1" : "";
const pageTitle = name => `<h1 class="${titleSize(name)}">${esc(name)}</h1>`;

/**
 * Шапка страницы исполнителя, альбома, плейлиста, жанра или пользователя: обложка и блок с подписями
 * (inner). letter — крупная буква на обложке без картинки (пользователь без аватара).
 */
/** Шапка страницы: обложка (round — круглая, zoom — открывается на весь экран) и подписи; big — крупная обложка (альбом, исполнитель). */
function pageHead({ id, pair, img, round = false, zoom = false, big = false, inner, letter = "" }) {
  const mark = !img && letter ? `<b class="cvl">${esc(letter.toUpperCase())}</b>` : "";
  const cls = "cv" + (round ? " r" : "") + (img ? (zoom ? " im zm" : " im") : "") + (mark ? " lt" : "");
  return `<div class="head${big ? " big" : ""}"><div class="${cls}" data-p="${coverPattern(id)}"${styleAttr(coverStyle(pair, img))}${zoom ? zoomAttr(img) : ""}>${mark}</div><div>${inner}</div></div>`;
}

/* ===== Кнопка «Слушать» =====
   Пока играет именно этот список — альбом, исполнитель, плейлист, жанр, подборка, любимые треки, —
   кнопка нажата: значок паузы и «Пауза», а на паузе — «Продолжить». Повторное нажатие ставит на паузу
   или продолжает, а не запускает список заново. «Этот список играет» — очередь собрана из него
   (QUEUE.src) и звучит один из его треков. Состояние обновляет syncListenButtons (из ui()). */

/** Подписи состояний кнопки (ключи для t()): "" — не играет, on — играет, paused — на паузе. */
const LISTEN_LABEL = { "": "Слушать", on: "Пауза", paused: "Продолжить" };

/** Состояние кнопки для списка треков ids. */
function listenState(ids) {
  if (!S.cur || !QUEUE.src || !ids.length) return "";
  const list = playable(ids);
  if (list.join(",") !== QUEUE.src || !list.includes(S.cur)) return "";
  return S.play ? "on" : "paused";
}

/** Треки кнопки: альбом, исполнитель или плейлист (playc) либо готовый список в data-id (playids). */
const listenIds = btn => btn.dataset.a == "playc"
  ? tracksOf(btn.dataset.t, btn.dataset.id)
  : String(btn.dataset.id || "").split(",").map(Number).filter(Boolean);

const listenAttrs = st => ` data-st="${st}" aria-pressed="${!!st}"`;

/**
 * Кнопка «Слушать». playc — альбом, исполнитель или плейлист (type, id); playids — готовый список ids
 * (жанр, подборка, любимые треки). pair — окрасить в цвет обложки, cls — свой класс оформления (love —
 * красная, как сердце лайка). Все три подписи стоят в одной клетке, видна одна (CSS): ширина кнопки
 * не меняется, и соседние кнопки не сдвигаются при нажатии.
 */
function listenButton({ action = "playc", type = "", id = "", ids = null, pair = null, cls = "" }) {
  const list = ids || tracksOf(type, id), st = listenState(list);
  const data = action == "playc" ? ` data-t="${type}" data-id="${id}"` : ` data-id="${list.join(",")}"`;
  return `<button class="cta lsn${pair ? " own" : ""}${cls ? " " + cls : ""}"${styleAttr("margin:0;" + (pair ? colorVars(pair) : ""))} data-a="${action}"${data}${listenAttrs(st)}>` +
    icon(st == "on" ? "pause" : "play") +
    `<span class="lsl">${Object.values(LISTEN_LABEL).map(label => `<span>${t(label)}</span>`).join("")}</span></button>`;
}

/** «Слушать» в цвете обложки (альбом, исполнитель). */
const playButton = (type, id, pair) => listenButton({ type, id, pair });

/** Обновляет состояние всех кнопок «Слушать» на экране: значок, подпись (через data-st) и aria. */
function syncListenButtons() {
  $$("#mn .lsn").forEach(btn => {
    const st = listenState(listenIds(btn));
    if (btn.dataset.st === st) return;
    btn.dataset.st = st;
    btn.setAttribute("aria-pressed", String(!!st));
    const use = btn.querySelector("svg use");
    if (use) use.setAttribute("href", st == "on" ? "#pause" : "#play");
    if (btn.classList.contains("pb")) btn.setAttribute("aria-label", t(LISTEN_LABEL[st]));
  });
}

/** «Слушать»: этот список уже играет — пауза или продолжение, иначе — список с начала. */
function listen(btn, ids) {
  if (btn && btn.classList.contains("lsn") && listenState(ids)) return toggle();
  playList(ids);
}

/** Лайки альбомов, исполнителей и плейлистов: набор в S, действие и запрос к API (тексты — ключи для t()). */
const LIKES = {
  al: {
    set: "alLiked", action: "allike", url: id => `/favorites/albums/${id}`,
    login: "Войдите, чтобы добавлять в медиатеку",
    added: "Альбом добавлен в медиатеку", removed: "Альбом убран из медиатеки"
  },
  ar: {
    set: "arLiked", action: "arlike", url: id => `/favorites/artists/${id}`,
    login: "Войдите, чтобы добавлять в медиатеку",
    added: "Исполнитель добавлен в медиатеку", removed: "Исполнитель убран из медиатеки"
  },
  pl: {
    set: "plLiked", action: "plike", url: id => `/playlists/${id}/like`,
    login: "Войдите, чтобы добавлять плейлисты в медиатеку",
    added: "Плейлист добавлен в медиатеку", removed: "Плейлист убран из медиатеки"
  }
};

const likeTitle = on => on ? t("Убрать из медиатеки") : t("Добавить в медиатеку");

/** Сердечко «в медиатеку»; pair — окрасить в цвет обложки. */
function likeButton(kind, id, pair) {
  const on = S[LIKES[kind].set].has(+id);
  return `<button class="ic lk plk${pair ? " own" : ""}${on ? " on" : ""}" data-a="${LIKES[kind].action}" data-id="${id}"${pair ? styleAttr(colorVars(pair)) : ""} ` +
    `aria-label="${t("Нравится")}" title="${likeTitle(on)}">${icon("heart")}</button>`;
}

const emptyNote = text => `<p class="empty">${text}</p>`;


/* ==========================================================================
   Главная: «Трек дня», «Исполнитель недели», «Для этого часа»
   ========================================================================== */

/** Название и цвета часового микса по времени суток. */
function hourMix() {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return { n: t("Утренний микс"), c: ["#f2a33a", "#8a3b12"] };
  if (h >= 12 && h < 18) return { n: t("Дневной микс"), c: ["#2bb7c9", "#0b4a66"] };
  if (h >= 18 && h < 23) return { n: t("Вечерний микс"), c: ["#e0568a", "#4a1a5e"] };
  return { n: t("Ночной микс"), c: ["#7a62d6", "#241a5c"] };
}

/** Исполнитель недели — у него больше всего прослушиваний за последние 7 дней. */
const weekArtist = () => AR.length ? [...AR].sort((a, b) => (b.wk - a.wk) || (b.ml - a.ml) || (a.id - b.id))[0] : null;

function bento() {
  const day = S.daily && canPlay(track(S.daily.id)) ? track(S.daily.id) : null;   // трек дня (см. loadDaily)
  const star = weekArtist(), mix = hourMix();
  const hourCount = S.rec ? S.rec.forHour.length : 0;
  if (!day && !star) return "";

  const dayTile = day
    ? `<button class="bn${trackCover(day) ? " im" : ""}" data-a="playids" data-id="${day.id}"${styleAttr(coverStyle(trackPair(day.id), trackCover(day)))}>` +
      `<small>${t("Трек дня")}</small><b>${esc(day.t)}</b><span>${esc(artistLine(day))}</span></button>`
    : "";
  const starTile = star
    ? `<button class="bn${star.pic ? " im" : ""}" data-a="open" data-t="ar" data-id="${star.id}"${styleAttr(coverStyle(star.c, star.pic))}>` +
      `<small>${t("Исполнитель недели")}</small><b>${esc(star.n)}</b><span>${star.wk ? fmtPlays(star.wk) + t(" за неделю") : fmtListeners(star.ml)}</span></button>`
    : "";
  const hourTile = hourCount
    ? `<button class="bn" data-a="hourpg"${styleAttr(colorVars(mix.c))}>` +
      `<small>${t("Для этого часа")}</small><b>${mix.n}</b><span>${nTracks(hourCount)} ${t("для вас")}</span></button>`
    : "";
  return `<div class="bento${hourCount ? "" : " n2"}">${dayTile}${starTile}${hourTile}</div>`;
}

/**
 * «Рекомендуемые исполнители»: порядок задаёт сервер (по прослушиваниям, лайкам, похожим
 * слушателям и жанрам; среди первых — и незнакомые), остальные идут следом по популярности.
 * Пока подборка не пришла — самые слушаемые за месяц и неделю.
 */
function recArtists() {
  const popular = AR.filter(a => !S.noAr.has(a.id)).sort((a, b) => (b.ml - a.ml) || (b.wk - a.wk) || (a.id - b.id));
  const ids = S.rec && S.rec.artists ? S.rec.artists : [];
  if (!ids.length) return popular;
  const seen = new Set(), out = [];
  ids.forEach(id => {
    const a = AR.find(x => x.id == id);
    if (a && !seen.has(a.id) && !S.noAr.has(a.id)) {
      seen.add(a.id);
      out.push(a);
    }
  });
  popular.forEach(a => { if (!seen.has(a.id)) out.push(a); });
  return out;
}

/**
 * «Рекомендуемые жанры»: порядок от сервера (интерес человека, популярность жанра и то,
 * что он слушает в этот час); пока подборки нет — по прослушиваниям жанра.
 */
function recGenres() {
  const all = genres(), plays = new Map(all.map(n => [n, 0]));
  T.forEach(x => { if (x.g) plays.set(x.g, plays.get(x.g) + (x.pc || 0)); });
  const byPlays = all.sort((a, b) => (plays.get(b) - plays.get(a)) || a.localeCompare(b));
  const ranked = S.rec && S.rec.genres ? S.rec.genres.filter(g => plays.has(g)) : [];
  return [...ranked, ...byPlays.filter(g => !ranked.includes(g))];
}


/* ==========================================================================
   Жанры: цвет и мозаика
   ========================================================================== */

let genreColorCache = { key: "", map: new Map() };

/** Сочная пара одного оттенка; жёлтые и салатовые светлее, иначе уходят в горчицу. */
function vividPair(hue) {
  const yellow = hue > 70 && hue < 135;
  return [oklchToHex(yellow ? .84 : .68, .2, hue), oklchToHex(yellow ? .7 : .52, .2, hue - (yellow ? 40 : 28))];
}

/**
 * Цвет жанра — оттенок самого цветного альбома этого жанра, доведённый до
 * сочного (если все альбомы серые — оттенок по названию). Близкие оттенки
 * разных жанров разводятся, чтобы плитки не сливались.
 */
function genreColor(name) {
  const key = T.length + "|" + AL.length;   // пересчёт при изменении каталога
  if (genreColorCache.key != key) {
    genreColorCache = { key, map: new Map() };
    const all = genres(), used = [], gap = Math.min(60, 300 / Math.max(1, all.length));
    const hueDistance = (a, b) => {
      const d = Math.abs(a - b) % 360;
      return Math.min(d, 360 - d);
    };
    all.forEach(g => {
      let hue = fnv1a("genre" + g) % 360, best = .045;   // ниже этой насыщенности альбом считается серым
      T.forEach(x => {
        if (x.g != g) return;
        const [, chroma, h] = toOklch(trackPair(x.id)[0]);
        if (chroma > best) {
          best = chroma;
          hue = h;
        }
      });
      for (let k = 0; k < 12 && used.some(u => hueDistance(u, hue) < gap); k++) hue = (hue + 31) % 360;
      used.push(hue);
      genreColorCache.map.set(g, vividPair(hue));
    });
  }
  return genreColorCache.map.get(name) || vividPair(fnv1a("genre" + name) % 360);
}

/** Плитка жанра. tile — раскладка из mosaic(): место в сетке, оформление и угол подписи. */
function genreTile(name, tile) {
  const cls = ["gk-" + tile.corner, ...tile.extra].join(" ");
  const css = colorVars(genreColor(name)) + ";" + tile.place + ";" + tile.look;
  return `<button class="gt ${cls}" data-a="gen" data-id="${esc(name)}"${styleAttr(css)}>` +
    `<b>${esc(name)}</b><small>${nTracks(genreCount(name))}</small></button>`;
}

/*
 * Мозаика жанров: площадь плитки строго зависит от числа треков в жанре — больше треков,
 * крупнее плитка, и это сравнимо по всей мозаике, а не только внутри блока.
 * Жанры идут блоками по 4 (блок — «ряд» для «Показать ещё»). Высота блока пропорциональна
 * его суммарному весу, поэтому одна клетка сетки везде соответствует одной и той же доле
 * «веса». Блок режется на плитки ровно по долям; случайны только порядок жанров и направление
 * разрезов (зерно — день и набор жанров, раскладка постоянна в течение суток). Размеры — в ячейках
 * CSS-сетки: 24 колонки на компьютере, 12 — на телефоне.
 */

/** Сколько треков в жанре (по каталогу в памяти). */
const genreCount = name => T.reduce((n, x) => n + (x.g == name), 0);

/**
 * «Вес» жанра — площадь его плитки: прямо пропорциональна числу треков (жанр с 60 треками
 * вдвое больше жанра с 30). Чтобы маленький жанр не превратился в щель, у плитки есть
 * наименьший размер (minW × minH в MOSAIC) — только он и может нарушить пропорцию.
 */
const genreWeight = name => Math.max(1, genreCount(name));

/**
 * Рекурсивный раскрой прямоугольника [col, row, w, h] на плитки с площадью ровно
 * пропорционально весам items (с округлением до клеток). Возвращает [[индекс, col, row, w, h], …].
 */
function carve(rect, items, o) {
  if (items.length == 1) return [[items[0].i, ...rect]];
  const [c, r, w, h] = rect, R = o.R;
  const k = 1 + Math.floor(R() * (items.length - 1));   // где разделить список
  const A = items.slice(0, k), B = items.slice(k);
  const weightOf = list => list.reduce((sum, y) => sum + y.w, 0), share = weightOf(A) / (weightOf(A) + weightOf(B));

  let vertical = w * o.aspect > h ? R() < .8 : R() < .25;   // широкий прямоугольник чаще режем поперёк
  if (vertical && w < o.minW * 2) vertical = false;
  if (!vertical && h < o.minH * 2) vertical = true;

  const len = vertical ? w : h, min = vertical ? o.minW : o.minH;
  const cut = Math.max(min, Math.min(len - min, Math.round(len * share)));
  const rectA = vertical ? [c, r, cut, h] : [c, r, w, cut];
  const rectB = vertical ? [c + cut, r, w - cut, h] : [c, r + cut, w, h - cut];
  return [...carve(rectA, A, o), ...carve(rectB, B, o)];
}

/**
 * Из 150 случайных раскроев выбирает лучший. Главное — размер: площади как можно точнее
 * пропорциональны весам, а жанр с бо́льшим числом треков никогда не получает плитку меньше
 * (иначе штраф, перевешивающий всё остальное). Дальше — плитки не меньше минимума и не слишком
 * вытянутые; разнообразие форм — лишь при равной точности.
 * Возвращает [колонка, ряд, ширина, высота] по номеру жанра в блоке.
 */
function pickLayout(rect, items, o) {
  const total = items.reduce((sum, y) => sum + y.w, 0), area = rect[2] * rect[3], R = o.R;
  let best = null, bestScore = -Infinity;
  for (let attempt = 0; attempt < 150; attempt++) {
    const order = items.slice();
    for (let k = order.length - 1; k > 0; k--) {
      const j = Math.floor(R() * (k + 1));
      [order[k], order[j]] = [order[j], order[k]];
    }
    const tiles = carve(rect, order, o);
    const size = new Map(tiles.map(x => [x[0], x[3] * x[4]]));
    const weight = new Map(items.map(y => [y.i, y.w]));
    let inversions = 0;
    items.forEach(a => items.forEach(b => {
      if (a.w > b.w * 1.03 && size.get(a.i) < size.get(b.i)) inversions++;
    }));
    const fits = tiles.every(x => x[3] >= o.minW && x[4] >= o.minH);
    const error = tiles.reduce((e, x) => e + Math.abs(x[3] * x[4] / area - weight.get(x[0]) / total), 0);
    // соотношение сторон в пикселях: клетка шире, чем выше (cell — ширина клетки к высоте)
    const stretched = tiles.reduce((e, x) => { const k = x[3] * o.cell / x[4]; return e + (k > 5 ? k - 5 : k < .4 ? 1 / k - 2.5 : 0); }, 0);
    const variety = new Set(tiles.map(x => x[3])).size + new Set(tiles.map(x => x[4])).size;
    const score = (fits ? 0 : -100) - inversions * 50 - error * 160 - stretched * 3 + variety * .3 + R() * .2;
    if (score > bestScore) {
      bestScore = score;
      best = { tiles, fits, error, inversions };
    }
  }
  const byIndex = [];
  best.tiles.forEach(([i, ...box]) => { byIndex[i] = box; });
  return { tiles: byIndex, ok: best.fits && !best.inversions && best.error <= MOSAIC_TOLERANCE, error: best.error };
}

/** Насколько площади могут расходиться с весами (сумма отклонений долей), чтобы раскрой считался точным. */
const MOSAIC_TOLERANCE = .07;

/**
 * Раскрой блока шириной cols: начиная с высоты h, блок растёт (не больше чем на 8 рядов), пока
 * плитки не встанут точно по весам и не меньше минимума. Нужно, когда рядом с большим жанром
 * несколько маленьких: в низком блоке им не хватило бы места и пропорции бы поехали.
 */
function fitLayout(cols, h, items, o) {
  let best = null;
  for (let rows = h; rows <= h + 8; rows++) {
    const layout = pickLayout([1, 1, cols, rows], items, o);
    if (!best || layout.ok || layout.error < best.layout.error - .02) best = { rows, layout };
    if (layout.ok) break;
  }
  return best;
}

const mosaicCache = new Map();

/**
 * Высота самого «тяжёлого» блока в рядах сетки и минимумы плитки: главная (живая мозаика),
 * поиск (спокойная) и телефон. Остальные блоки ниже — пропорционально своему весу.
 */
const MOSAIC = {
  home: { H: 12, minW: 4, minH: 3, cell: 1.6 },
  search: { H: 11, minW: 5, minH: 3, cell: 1.6 },
  phone: { H: 16, minW: 4, minH: 3, cell: 1.1 }
};

/** Раскладка блока b (жанры b*4…b*4+3): высота блока H/MH и плитки для компьютера (d) и телефона (m). */
function mosaicBlock(b, names, salt) {
  const key = salt + dayNumber() + ":" + b + ":" + names.map(g => g + genreCount(g)).join("|");
  if (!mosaicCache.has(key)) {
    const R = seededRandom(fnv1a("mos" + key)), part = names.slice(b * 4, b * 4 + 4);
    const items = part.map((g, i) => ({ i, w: genreWeight(g) }));
    const blockWeight = k => names.slice(k * 4, k * 4 + 4).reduce((sum, g) => sum + genreWeight(g), 0);
    let maxWeight = 0;
    for (let k = 0; k * 4 < names.length; k++) maxWeight = Math.max(maxWeight, blockWeight(k));
    const share = blockWeight(b) / (maxWeight || 1);   // блок с более «тяжёлыми» жанрами выше — ровно во столько раз
    const desk = salt ? MOSAIC.search : MOSAIC.home, phone = MOSAIC.phone;
    // в одном ряду поместится не больше 24 / minW плиток — ниже высоту не опускаем
    const H = Math.max(desk.minH * (part.length > 24 / desk.minW ? 2 : 1), Math.round(desk.H * share));
    const MH = Math.max(phone.minH * (part.length > 12 / phone.minW ? 2 : 1), Math.round(phone.H * share));
    const d = fitLayout(24, H, items, { R, ...desk, aspect: 1.4 }), m = fitLayout(12, MH, items, { R, ...phone, aspect: .8 });
    mosaicCache.set(key, { H: d.rows, MH: m.rows, d: d.layout.tiles, m: m.layout.tiles });
  }
  return mosaicCache.get(key);
}

const CORNERS = ["bl", "tl", "tr", "bl", "br", "c"];   // угол подписи; нижний левый — вдвое чаще

/**
 * Раскладка i-й плитки. salt различает раскладки на разных экранах; пустой salt —
 * главная: там плитки «живые» — заметный наклон и сдвиг (соседи могут касаться
 * и чуть наезжать друг на друга), свои скругления, кольцо и подача названия.
 */
function mosaic(i, names, salt = "") {
  const b = Math.floor(i / 4), block = mosaicBlock(b, names, salt), j = i % 4, wild = !salt;
  let rowOffset = 0, mobileRowOffset = 0;   // блоки идут друг под другом
  for (let k = 0; k < b; k++) {
    const prev = mosaicBlock(k, names, salt);
    rowOffset += prev.H;
    mobileRowOffset += prev.MH;
  }
  const [c, r, w, h] = block.d[j], [mc, mr, mw, mh] = block.m[j];
  const R = seededRandom(fnv1a("gt" + salt + dayNumber() + ":" + names[i]));
  const spread = () => R() * 2 - 1;   // случайное число от −1 до 1

  const fs = Math.max(15, Math.min(34, 7 + Math.sqrt(w * h) * 2.4, 4 + w * 2.6));   // крупнее плитка — крупнее подпись, но слово влезает по ширине
  const mfs = Math.max(13, Math.min(24, 5 + mw * 1.9 + mh * .35));

  // Наклон тем меньше, чем крупнее плитка: большая плитка при том же угле сильнее «вылезает» за ячейку
  const size = Math.min(1, (wild ? 9 : 7) / Math.max(w, h * 1.6));
  const tilt = (spread() * (wild ? 3.4 : 1.6) * size).toFixed(2);
  const dx = Math.round(spread() * (wild ? 9 : 3)), dy = Math.round(spread() * (wild ? 7 : 2));
  const radius = 14 + Math.round(R() * 22), angle = Math.round(R() * 360);
  const corner = CORNERS[Math.floor(R() * CORNERS.length)];

  const place = `--gc:${c} / span ${w};--gr:${r + rowOffset} / span ${h};--mc:${mc} / span ${mw};--mr:${mr + mobileRowOffset} / span ${mh}`;
  let look = `--fs:${fs.toFixed(1)}px;--mfs:${mfs.toFixed(1)}px;--tl:${tilt}deg;--dx:${dx}px;--dy:${dy}px;--rd:${radius}px;--ga:${angle}deg`;
  const extra = [];

  if (wild) {
    // неровная форма: у каждого угла свой радиус
    const corners = () => 8 + Math.round(R() * 38);
    look += `;--rd:${corners()}px ${corners()}px ${corners()}px ${corners()}px`;

    // кольцо — в стороне от подписи, своего размера и толщины
    const centerSpot = [R() < .5 ? .1 : .9, R() < .5 ? .15 : .85];
    const far = { bl: [.62, .22], tl: [.7, .8], tr: [.25, .8], br: [.28, .25], c: centerSpot }[corner];
    const ox = Math.round((far[0] + (R() - .5) * .3) * 100), oy = Math.round((far[1] + (R() - .5) * .3) * 100);
    const ring = Math.round(70 + R() * 120 * Math.min(1.4, Math.sqrt(w * h) / 9));
    look += `;--ox:${ox}%;--oy:${oy}%;--ds:${ring}px;--dw:${Math.round(8 + R() * 10)}px`;
    extra.push("ring");

    const pxW = w * 44, pxH = h * 34;   // примерный размер плитки на компьютере
    if (pxH > pxW * 1.15 && pxW < 300 && R() < .75) {
      extra.push("vt");                                               // высокая и узкая — название вертикально
    } else if (w * h >= 70 && R() < .55) {
      extra.push("lg");                                               // крупная — название огромным «плакатом»
      look += `;--fs:${Math.min(fs * 1.9, 6 + w * 3.3).toFixed(1)}px`;
    }
  }

  return { place, look, corner, extra, salt };
}

const genreMosaic = (names, salt) => names.map((name, i) => genreTile(name, mosaic(i, names, salt))).join("");


/* ==========================================================================
   Панель модератора: строки списков
   ========================================================================== */

/** Сколько строк каждого списка видно сразу; остальные — под «Показать ещё». */
const MOD_LIMIT = { users: 15, pls: 15, fb: 15, ar: 5, al: 5, tr: 5 };

function modList(k, rows, empty) {
  if (!rows.length) return emptyNote(empty);
  const key = "m-" + k, open = S.ex[key], rest = rows.slice(MOD_LIMIT[k]);
  return `<ul class="mlist">${rows.slice(0, MOD_LIMIT[k]).join("")}</ul>` +
    (rest.length ? `<div class="xwrap${open ? " open" : ""}" data-xk="${key}"><ul class="mlist">${rest.join("")}</ul></div>` + moreButton(key, rest.length, open) : "");
}

/** Строка списка модератора; attrs — дополнительные атрибуты строки. */
const modRow = (left, status, actions, details = "", attrs = "") =>
  `<li class="mr"${attrs}><div class="mrl">${left}</div><div class="mrs">${status}</div><div class="mra">${actions}</div>${details}</li>`;

/** Свёрнутая подробность в строке: начало причины и дата; по нажатию — полный текст и точное время. */
const detailsToggle = (key, tag, reason, date) =>
  `<button class="bsum" data-a="bx" data-id="${key}" aria-expanded="${S.bx[key] ? "true" : "false"}">${tag}` +
  `<span class="bs-r">${esc(reason)}</span>${date ? `<span class="bs-d">${esc(date)}</span>` : ""}</button>`;

const detailsBox = (key, rows) =>
  `<div class="mrd" id="bx-${key}"${S.bx[key] ? "" : " hidden"}><dl class="kv">` +
  rows.filter(r => r[1]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("") + `</dl></div>`;

const miniCover = (pair, img) => `<span class="mini-cv"${styleAttr(coverStyle(pair, img, 96))}></span>`;

function modUserRow(u) {
  const key = "u" + u.userId, forever = isForever(u.bannedUntil);
  const status = u.isBanned
    ? detailsToggle(key, t('<span class="tag bad">Заблокирован</span>'), u.banReason || "", forever ? t("до разблокировки") : t("до ") + fmtDate(u.bannedUntil))
    : `<span class="tag">${u.isModerator ? t("Модератор") : t("Активен")}</span>`;
  const actions = u.isModerator ? "" :
    `<button class="btn ${u.isBanned ? "p" : "g"}" data-a="block" data-id="${u.userId}">${u.isBanned ? t("Разблокировать") : t("Заблокировать")}</button>` +
    `<button class="btn g" data-a="rav" data-id="${u.userId}"${u.avatarUrl ? "" : " disabled"}>${t("Удалить аватар")}</button>` +
    `<button class="btn d" data-a="udel" data-id="${u.userId}">${t("Удалить")}</button>`;
  const details = u.isBanned ? detailsBox(key, [
    [t("Причина"), u.banReason],
    [t("Заблокирован"), fmtDateTime(u.bannedAt)],
    [t("Действует до"), forever ? t("до разблокировки") : fmtDateTime(u.bannedUntil)],
    [t("Зарегистрирован"), fmtDateTime(u.createdAt)]
  ]) : "";
  const left = avatarHtml(u.avatarUrl, u.username) + `<span class="mrt"><b>${esc(u.username)}</b><small>${esc(u.email)}</small></span>`;
  return modRow(left, status, actions, details);
}

function modPlaylistRow(p) {
  const key = "p" + p.id;
  let status = p.h
    ? detailsToggle(key, t('<span class="tag bad">Скрыт</span>'), p.hrs, p.hat ? fmtDate(p.hat) : "")
    : t('<span class="tag">Публичный</span>');
  if (p.h && p.req) status += t('<span class="tag ask">Заявка на разблокировку</span>');
  const actions =
    (p.h ? `<button class="btn p" data-a="hide" data-id="${p.id}">${t("Показать")}</button>` : `<button class="btn g" data-a="hide" data-id="${p.id}">${t("Скрыть")}</button>`) +
    (p.h && p.req ? `<button class="btn g" data-a="rjct" data-id="${p.id}">${t("Отклонить заявку")}</button>` : "") +
    `<button class="btn d" data-a="mdel" data-id="${p.id}">${t("Удалить")}</button>`;
  const details = p.h ? detailsBox(key, [
    [t("Причина"), p.hrs],
    [t("Скрыт"), fmtDateTime(p.hat)],
    [t("Заявка владельца"), p.req],
    [t("Заявка отправлена"), p.req ? fmtDateTime(p.reqAt) : ""],
    [t("Ответ на прошлую заявку"), p.rply]
  ]) : "";
  const left = miniCover(playlistPair(p), playlistCover(p)) +
    `<span class="mrt"><a href="#" data-a="open" data-t="pl" data-id="${p.id}" class="mrn">${esc(p.n)}</a><small>${esc(p.o)} · ${nTracks(p.tr.length)}</small></span>`;
  return modRow(left, status, actions, details);
}

/**
 * Тип сообщения обратной связи: подпись и класс метки. Цвет метки у каждого типа свой — тот же,
 * что в окне отправки и в «Состоянии сайта» статистики (--fb-* в styles.css). code — обращение
 * «код не пришёл» от человека без аккаунта.
 */
const FB_KIND = {
  idea: ["Идея", "fbi-idea"], bug: ["Проблема", "fbi-bug"], request: ["Запрос", "fbi-request"], code: ["Код не пришёл", "fbi-code"]
};

/**
 * Сообщение обратной связи: автор, метка типа, начало текста (по нажатию — весь текст
 * с датами), справа — «Учтено» или, в учтённых, «Вернуть в новые».
 */
function modFeedbackRow(f) {
  const key = "f" + f.feedbackID, [kindTitle, kindCls] = FB_KIND[f.kind] || FB_KIND.idea;
  // «Код не пришёл»: автора нет — вместо имени адрес, где ждали код, и для чего (регистрация или новый пароль)
  const code = f.kind == "code", where = f.purpose == "reset" ? t("Восстановление пароля") : t("Регистрация");
  const text = f.text || (code ? t("Без пояснения") : "");
  const start = text.length > 90 ? text.slice(0, 90).trimEnd() + "…" : text;
  const status = detailsToggle(key, `<span class="tag ${kindCls}">${t(kindTitle)}</span>`, start, fmtDate(f.createdAt));
  const actions = f.resolvedAt
    ? `<button class="btn g" data-a="fbback" data-id="${f.feedbackID}">${t("Вернуть в новые")}</button>`
    : `<button class="btn p" data-a="fbok" data-id="${f.feedbackID}">${t("Учтено")}</button>`;
  const details = detailsBox(key, [
    ...(code ? [[t("Почта"), f.email], [t("Где ждали код"), where]] : []),
    [t("Сообщение"), text],
    [t("Отправлено"), fmtDateTime(f.createdAt)],
    [t("Учтено"), f.resolvedAt ? fmtDateTime(f.resolvedAt) + (f.resolvedByName ? " · " + f.resolvedByName : "") : ""]
  ]);
  const left = avatarHtml(f.avatarUrl, f.username) +
    `<span class="mrt"><b>${esc(f.username)}</b><small>${code ? t("Без аккаунта") + " · " + where : fmtDateTime(f.createdAt)}</small></span>`;
  return modRow(left, status, actions, details, ` data-fb="${f.feedbackID}"`);
}

/** Раздел «Обратная связь»: переключатель «Новые / Учтённые» и список. */
function modFeedbackBody(q) {
  if (!S.fb) return t('<p class="skel">Загрузка…</p>');
  const list = (S.fbv == "done" ? S.fb.done : S.fb.open) || [];
  if (S.fbv == "done" && !S.fb.done) return t('<p class="skel">Загрузка…</p>');
  const rows = list.filter(f => matchesQuery(q, f.username, f.text)).map(modFeedbackRow);
  return modList("fb", rows, q ? t("Ничего не нашлось.") : S.fbv == "done" ? t("Учтённых сообщений пока нет.") : t("Новых сообщений нет — всё разобрано."));
}

const DELETE_ACTION = { ar: "delAr", al: "delA", tr: "delT" };

/** Строка каталога: нажатие открывает карточку с подробностями, справа — правка, extra (объединение) и удаление. */
const modCatalogRow = (type, id, pair, img, title, meta, extra = "") =>
  `<li class="mr"><div class="mrl g"><button class="mrb" data-a="minfo" data-t="${type}" data-id="${id}">${miniCover(pair, img)}` +
  `<span class="mrt"><b>${esc(title)}</b><small>${meta}</small></span></button></div><div class="mra">` +
  `<button class="btn g" data-a="medit" data-t="${type}" data-id="${id}">${t("Изменить информацию")}</button>${extra}` +
  `<button class="btn d" data-a="${DELETE_ACTION[type]}" data-id="${id}">${t("Удалить")}</button></div></li>`;

function modArtistRow(a) {
  const tracks = tracksOf("ar", a.id).length, albums = AL.filter(x => x.ar == a.id).length;
  return modCatalogRow("ar", a.id, a.c, a.pic, a.n,
    `${nTracks(tracks)} · ${albums} ${plural(albums, t("альбом"), t("альбома"), t("альбомов"))} · ${fmtListeners(a.ml)}`,
    `<button class="btn g" data-a="armerge" data-id="${a.id}">${t("Объединить")}</button>`);
}

const modAlbumRow = a => modCatalogRow("al", a.id, a.c, a.img, a.n,
  `${esc(artist(a.ar).n)}${a.y ? " · " + a.y : ""} · ${nTracks(T.filter(x => x.al == a.id).length)}`);

function modTrackRow(x) {
  const a = album(x.al);
  return modCatalogRow("tr", x.id, a.c, a.img, x.t,
    `${esc(artistLine(x))} · ${esc(a.n || t("без альбома"))}${x.g ? " · " + esc(x.g) : ""} · ${fmtPlays(x.pc)}${canPlay(x) ? "" : t(" · нет аудио")}`);
}

/**
 * Поиск по списку модератора: строки отфильтровываются сразу, без каскадного появления на каждую букву,
 * а страница не укорачивается под курсором — иначе при сужении списка поле поиска «прыгало» вверх.
 */
function filterModList(results, tab) {
  const rest = document.documentElement.scrollHeight - results.offsetHeight;   // всё, кроме списка
  results.style.minHeight = Math.max(0, Math.ceil(scrollY + innerHeight - rest)) + "px";
  results.innerHTML = modBody(tab);
  stagger();
  skipEntrance(results);
  ui();
}

/** Содержимое списка вкладки модератора с учётом строки поиска. */
function modBody(tab) {
  const q = S.mq[tab] || "", none = q ? t("Ничего не нашлось.") : t("Здесь пока пусто.");
  const newestFirst = list => [...list].sort((a, b) => b.id - a.id);
  switch (tab) {
    case "users":
      return modList("users", (S.users || []).filter(u => matchesQuery(q, u.username, u.email)).map(modUserRow), none);
    case "fb":
      return modFeedbackBody(q);
    case "pls":
      return modList("pls", newestFirst(PL.filter(p => p.uid != S.userId && matchesQuery(q, p.n, p.o))).map(modPlaylistRow),
        q ? none : t("Плейлистов других пользователей пока нет."));
    case "ar":
      return modList("ar", AR.filter(a => matchesQuery(q, a.n)).map(modArtistRow), none);
    case "al":
      return modList("al", newestFirst(AL).filter(a => matchesQuery(q, a.n, artist(a.ar).n)).map(modAlbumRow), none);
    default:
      return modList("tr", newestFirst(T).filter(x => matchesQuery(q, x.t, artistLine(x), album(x.al).n)).map(modTrackRow), none);
  }
}

/** Блок на странице скрытого плейлиста: причина и заявка на разблокировку (видят владелец и модераторы). */
function hiddenNotice(p, own, mod) {
  if (!p.h || !(own || mod)) return "";
  let html = `<div class="notice"><b>${own ? t("Плейлист скрыт модератором") : t("Плейлист скрыт")}</b><p class="pre">${t("Причина:")} ${esc(p.hrs)}</p>` +
    (p.hat ? `<small>${fmtDateTime(p.hat)}</small>` : "");
  if (p.req) {
    html += `<p class="pre">${own ? t("Ваша заявка на разблокировку") : t("Заявка владельца")} (${fmtDateTime(p.reqAt)}): ${esc(p.req)}</p>` +
      (own ? t("<small>Ожидайте решения модератора.</small>") : "");
  } else if (own) {
    html += (p.rply ? `<p class="pre">${t("Предыдущая заявка отклонена:")} ${esc(p.rply)}</p>` : "") +
      `<p>${t("Измените плейлист так, чтобы причина исчезла, и подайте заявку на разблокировку.")}</p>` +
      `<div class="row" style="margin:0"><button class="btn g" data-a="editM" data-id="${p.id}">${t("Изменить плейлист")}</button>` +
      `<button class="btn p" data-a="appealM" data-id="${p.id}">${t("Подать заявку")}</button></div>`;
  }
  return html + `</div>`;
}


/* ==========================================================================
   Комбобокс — выпадающий список с поиском (исполнитель и альбом в формах)
   Выбранное значение хранится в скрытом input, видимое поле — фильтр.
   data-dep — поле, от которого зависит список (альбомы выбранного исполнителя).
   ========================================================================== */

function comboItems(src, dep) {
  if (src == "ar") return AR.map(a => ({ v: a.id, t: a.n, s: "" }));
  if (src == "gen") return genres().sort((a, b) => a.localeCompare(b)).map(g => ({ v: g, t: g, s: "" }));
  return AL.filter(a => !dep || a.ar == dep).map(a => ({ v: a.id, t: a.n, s: dep ? "" : artist(a.ar).n }));
}

/** Комбобокс: name — поле формы, src — ar | al, dep — поле-зависимость, exclude — значение, которого нет в списке. */
function combo(name, label, src, selected, dep, exclude) {
  const cur = comboItems(src, 0).find(i => i.v == selected);
  return `<div class="fld">${label}<div class="cb" data-src="${src}"${dep ? ` data-dep="${dep}"` : ""}${exclude ? ` data-ex="${exclude}"` : ""}>` +
    `<input type="hidden" name="${name}" value="${cur ? cur.v : ""}">` +
    `<input class="cbi" type="text" autocomplete="off" placeholder="${t("Начните вводить для поиска")}" value="${esc(cur ? cur.t : "")}" aria-label="${esc(label)}">` +
    `<div class="cbl" hidden></div></div></div>`;
}

/**
 * Комбобокс со свободным вводом (жанр): выглядит и работает как обычный, подсказки — из каталога,
 * но можно вписать и новое значение. Значение — сам текст (в скрытом поле name).
 */
function freeCombo(name, label, src, value) {
  return `<div class="fld">${label}<div class="cb" data-src="${src}" data-free="1">` +
    `<input type="hidden" name="${name}" value="${esc(value || "")}">` +
    `<input class="cbi" type="text" autocomplete="off" placeholder="${t("Выберите или впишите новый")}" value="${esc(value || "")}" aria-label="${esc(label)}">` +
    `<div class="cbl" hidden></div></div></div>`;
}

/** Пункты списка с учётом поля-зависимости и исключённого значения (data-ex: сам объединяемый исполнитель). */
const comboOptions = cb => comboItems(cb.dataset.src, comboDep(cb)).filter(i => String(i.v) != cb.dataset.ex);

const comboValue = cb => cb.querySelector("input[type=hidden]");
const comboInput = cb => cb.querySelector(".cbi");
const comboList = cb => cb.querySelector(".cbl");

/** Значение поля, от которого зависит список (0 — нет зависимости). */
function comboDep(cb) {
  const dep = cb.dataset.dep;
  return dep ? +cb.closest("form").querySelector(`[name=${dep}]`).value || 0 : 0;
}

function comboShow(cb, filter) {
  const items = comboOptions(cb).filter(i => matchesQuery(filter, i.t, i.s));
  const list = comboList(cb), free = !!cb.dataset.free;
  // при свободном вводе первый пункт не выбран заранее: Enter оставляет вписанное, а не подменяет его
  list.innerHTML = items.length
    ? items.map((i, k) => `<button type="button" class="${k || free ? "" : "on"}" data-v="${esc(i.v)}" data-t="${esc(i.t)}">${esc(i.t)}${i.s ? `<small>${esc(i.s)}</small>` : ""}</button>`).join("")
    : free ? t('<div class="cbe">Такого ещё нет — сохранится как вписано</div>') : t('<div class="cbe">Ничего не найдено</div>');
  list.hidden = false;
}

function comboPick(cb, value, text) {
  const hidden = comboValue(cb);
  hidden.value = value;
  comboInput(cb).value = text;
  comboList(cb).hidden = true;
  hidden.dispatchEvent(new Event("change", { bubbles: true }));   // обновит зависимые списки
}

/** При уходе из поля: точное совпадение текста выбирается, иначе возвращается прежний выбор. */
function comboSettle(cb) {
  const hidden = comboValue(cb), input = comboInput(cb), items = comboOptions(cb);
  const exact = items.filter(x => normText(x.t) == normText(input.value).trim());
  if (cb.dataset.free) {
    // свободный ввод: совпадение с каталогом берёт его написание, иначе остаётся вписанное
    const text = exact.length ? exact[0].t : input.value.trim();
    input.value = hidden.value = text;
    comboList(cb).hidden = true;
    return;
  }
  if (exact.length == 1 && exact[0].v != hidden.value) return comboPick(cb, exact[0].v, exact[0].t);
  const cur = items.find(x => x.v == hidden.value);
  input.value = cur ? cur.t : "";
  if (!cur) hidden.value = "";
  comboList(cb).hidden = true;
}

/** Клавиатура в комбобоксе. true — клавиша обработана и дальше не идёт. */
function comboKeydown(e) {
  const input = e.target;
  if (!input.classList || !input.classList.contains("cbi")) return false;
  const cb = input.closest(".cb"), list = comboList(cb);

  if (e.key == "Escape") {
    if (list.hidden) return false;   // список закрыт — Esc закроет окно
    comboSettle(cb);
    return true;
  }
  if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return false;
  if (list.hidden) {
    if (e.key != "Enter") {
      e.preventDefault();
      comboShow(cb, input.value);
    }
    return false;
  }

  e.preventDefault();
  const buttons = [...list.querySelectorAll("button")];
  if (e.key == "Enter") {
    const active = list.querySelector("button.on") || (cb.dataset.free ? null : buttons[0]);
    if (active) comboPick(cb, active.dataset.v, active.dataset.t);
    else comboSettle(cb);   // свободный ввод без выбранной подсказки — остаётся вписанное
    return false;
  }
  if (!buttons.length) return false;
  let i = buttons.findIndex(b => b.classList.contains("on"));
  if (i >= 0) buttons[i].classList.remove("on");
  i = (i + (e.key == "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[i].classList.add("on");
  buttons[i].scrollIntoView({ block: "nearest" });
  return false;
}


/* ==========================================================================
   Свои выпадающие списки и календарь
   Системные <select> и <input type="date" | "datetime-local"> в каждом браузере выглядят
   по-своему и выбиваются из сайта. enhanceFields(root) прячет их (они остаются в форме
   и хранят значение) и ставит перед ними кнопку в стиле полей сайта (.pick). По нажатию
   под кнопкой открывается панель .pop — список вариантов или календарь (с временем для
   datetime-local). Выбор меняет значение исходного поля и посылает change, поэтому
   остальной код (например, «Своё время…» в окне блокировки) работает с ним как раньше.
   Панель живёт в body (в полноэкранном режиме — в нём): так её не обрезают окна с прокруткой.
   ========================================================================== */

const POP = { el: null, btn: null, field: null, month: null };

/** Исходное поле, которое заменяет кнопка .pick (стоит сразу за ней). */
const pickField = btn => btn.nextElementSibling;

const isoDay = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Заменяет системные списки и поля даты внутри root на свои (повторно — не трогает). */
function enhanceFields(root) {
  root.querySelectorAll("select:not([data-enh]), input[type=date]:not([data-enh]), input[type=datetime-local]:not([data-enh])").forEach(field => {
    const isSelect = field.tagName == "SELECT";
    field.dataset.enh = "1";
    field.classList.add("nat");
    field.tabIndex = -1;
    // кнопка стоит перед полем: щелчок по подписи <label> достаётся ей, а не спрятанному полю
    field.insertAdjacentHTML("beforebegin", `<button type="button" class="pick${isSelect ? "" : " pdate"}" aria-haspopup="${isSelect ? "listbox" : "dialog"}" ` +
      `aria-expanded="false"><span></span>${icon(isSelect ? "chev" : "cal")}</button>`);
    syncPick(field);
  });
}

/** Подпись на кнопке — выбранный вариант или дата в местном формате. */
function syncPick(field) {
  const btn = field.previousElementSibling;
  if (!btn || !btn.classList.contains("pick")) return;
  const label = btn.querySelector("span");
  if (field.tagName == "SELECT") {
    label.textContent = field.selectedOptions[0] ? field.selectedOptions[0].textContent : "";
    return;
  }
  const [date, time] = field.value.split("T");
  label.textContent = date ? date.split("-").reverse().join(".") + (time ? ", " + time.slice(0, 5) : "")
    : field.type == "date" ? t("Выберите дату") : t("Выберите дату и время");
  btn.classList.toggle("ph", !date);
}

/** Меняет значение исходного поля так, как будто его выбрали в нём самом. */
function setPickValue(field, value) {
  if (field.value === value) return syncPick(field);
  field.value = value;
  syncPick(field);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function openPick(btn) {
  if (POP.btn === btn) return closePick();
  closePick();
  const field = pickField(btn), pop = document.createElement("div");
  pop.className = "pop" + (field.tagName == "SELECT" ? " psel" : " pcal");
  Object.assign(POP, { el: pop, btn, field });
  if (field.tagName != "SELECT") {
    const day = field.value.slice(0, 10) || (field.min || "").slice(0, 10) || isoDay(new Date());
    POP.month = new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, 1);
  }
  (document.fullscreenElement || document.body).append(pop);
  renderPick();
  placePick();
  btn.setAttribute("aria-expanded", "true");
  btn.classList.add("open");
  requestAnimationFrame(() => pop.classList.add("on"));
  const first = pop.querySelector("button.on:not(:disabled)") || pop.querySelector("button:not(:disabled)");
  if (first) first.focus({ preventScroll: true });
}

function closePick(focusBack) {
  const { el, btn, field } = POP;
  if (!el) return;
  if (field && field.type == "datetime-local") clampToMin(field);
  el.classList.remove("on");
  setTimeout(() => el.remove(), 200);
  btn.setAttribute("aria-expanded", "false");
  btn.classList.remove("open");
  if (focusBack) btn.focus({ preventScroll: true });
  Object.assign(POP, { el: null, btn: null, field: null, month: null });
}

/** Время раньше разрешённого (min) — подтягивается к нему: срок блокировки не может быть в прошлом. */
function clampToMin(field) {
  if (field.value && field.min && field.value < field.min) setPickValue(field, field.min);
}

/** Содержимое панели: варианты списка или календарь месяца POP.month. */
function renderPick() {
  const { el, field } = POP;
  if (field.tagName == "SELECT") {
    el.setAttribute("role", "listbox");
    el.innerHTML = [...field.options].map(o =>
      `<button type="button" role="option" data-pv="${esc(o.value)}" class="${o.selected ? "on" : ""}" aria-selected="${o.selected}">${esc(o.textContent)}</button>`).join("");
    return;
  }
  el.setAttribute("role", "dialog");
  el.innerHTML = calendarHtml(field);
}

function calendarHtml(field) {
  const withTime = field.type == "datetime-local";
  const [date, time = ""] = field.value.split("T");
  const y = POP.month.getFullYear(), m = POP.month.getMonth();
  const shift = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
  const minDay = (field.min || "").slice(0, 10), today = isoDay(new Date());
  let cells = "<i></i>".repeat(shift);
  for (let d = 1; d <= days; d++) {
    const iso = `${y}-${pad2(m + 1)}-${pad2(d)}`;
    cells += `<button type="button" data-day="${iso}" class="${iso == date ? "on" : ""}${iso == today ? " td" : ""}"${minDay && iso < minDay ? " disabled" : ""}>${d}</button>`;
  }
  // 1 января 2024 года — понедельник: с него — подписи дней недели на языке сайта
  const week = [...Array(7)].map((_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: "short" }).replace(".", ""));
  const month = new Date(y, m, 1).toLocaleDateString(locale(), { month: "long" });
  const [hh, mm] = (time || (field.min || "").slice(11) || "12:00").split(":");
  return `<div class="calh"><button type="button" class="ic" data-mon="-1" aria-label="${t("Предыдущий месяц")}">${icon("chev")}</button>` +
    `<b>${esc(month[0].toUpperCase() + month.slice(1))} ${y}</b>` +
    `<button type="button" class="ic" data-mon="1" aria-label="${t("Следующий месяц")}">${icon("chev")}</button></div>` +
    `<div class="calw">${week.map(w => `<span>${esc(w)}</span>`).join("")}</div><div class="cald">${cells}</div>` +
    (withTime ? `<div class="calt"><span>${t("Время")}</span><input type="number" data-tm="h" min="0" max="23" value="${hh}" aria-label="${t("Часы")}">` +
      `<b>:</b><input type="number" data-tm="m" min="0" max="59" step="5" value="${mm}" aria-label="${t("Минуты")}"></div>` : "") +
    `<div class="calf"><button type="button" class="btn g" data-today>${t("Сегодня")}</button>` +
    (withTime ? `<button type="button" class="btn p" data-done>${t("Готово")}</button>` : "") + `</div>`;
}

/** Панель под кнопкой (не помещается снизу — над ней), не шире окна. */
function placePick() {
  const { el, btn } = POP;
  if (!el) return;
  if (!document.contains(btn)) return closePick();
  const r = btn.getBoundingClientRect();
  el.style.minWidth = el.classList.contains("psel") ? r.width + "px" : "";
  const w = el.offsetWidth, h = el.offsetHeight;
  const below = innerHeight - r.bottom - 10, up = h > below && r.top - 10 > below;
  el.style.left = clamp(r.left, 8, innerWidth - w - 8) + "px";
  el.style.top = (up ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
  el.classList.toggle("up", up);
}

/** Дата (и время из полей панели) → значение поля. */
function pickDay(iso) {
  const field = POP.field;
  if (field.type != "datetime-local") {
    setPickValue(field, iso);
    return closePick(true);
  }
  setPickValue(field, iso + "T" + pickTime());
  renderPick();
}

/** Время из полей панели «чч:мм» (в пределах суток). */
function pickTime() {
  const box = POP.el, num = (k, max) => clamp(Math.round(+box.querySelector(`[data-tm=${k}]`).value || 0), 0, max);
  return pad2(num("h", 23)) + ":" + pad2(num("m", 59));
}

document.addEventListener("click", e => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  const btn = el.closest(".pick");
  if (btn) return openPick(btn);
  if (!POP.el) return;
  if (!POP.el.contains(el)) return closePick();

  const option = el.closest("[data-pv]");
  if (option) {
    setPickValue(POP.field, option.dataset.pv);
    return closePick(true);
  }
  const nav = el.closest("[data-mon]");
  if (nav) {
    POP.month = new Date(POP.month.getFullYear(), POP.month.getMonth() + +nav.dataset.mon, 1);
    renderPick();
    placePick();
    const same = POP.el.querySelector(`[data-mon="${nav.dataset.mon}"]`);
    if (same) same.focus({ preventScroll: true });
    return;
  }
  const day = el.closest("[data-day]");
  if (day && !day.disabled) return pickDay(day.dataset.day);
  if (el.closest("[data-today]")) {
    const now = new Date();
    POP.month = new Date(now.getFullYear(), now.getMonth(), 1);
    return pickDay(isoDay(now));
  }
  if (el.closest("[data-done]")) return closePick(true);
});

// время в календаре: значение поля обновляется сразу (дата — выбранная или сегодняшняя)
document.addEventListener("input", e => {
  if (!POP.el || !e.target.matches || !e.target.matches(".pop [data-tm]")) return;
  const date = POP.field.value.slice(0, 10) || isoDay(new Date());
  setPickValue(POP.field, date + "T" + pickTime());
});

// системное поле поменяли напрямую (сброс формы, код) — кнопка показывает новое значение
document.addEventListener("change", e => {
  if (e.target.dataset && e.target.dataset.enh) syncPick(e.target);
});

/**
 * Клавиатура в панели: Esc закрывает её (а не окно под ней), стрелки ходят по вариантам и дням.
 * Слушаем на window в фазе перехвата — раньше общего обработчика клавиш.
 */
addEventListener("keydown", e => {
  if (!POP.el) return;
  if (e.key == "Escape" || e.key == "Tab") {
    if (e.key == "Escape") {
      e.preventDefault();
      e.stopPropagation();
    }
    return closePick(e.key == "Escape");
  }
  if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key) || (e.target.matches && e.target.matches("[data-tm]"))) return;
  const items = [...POP.el.querySelectorAll(POP.el.classList.contains("psel") ? "[data-pv]" : "[data-day]:not(:disabled)")];
  if (!items.length) return;
  e.preventDefault();
  e.stopPropagation();
  const i = items.indexOf(document.activeElement);
  const step = POP.el.classList.contains("psel") ? (e.key == "ArrowDown" || e.key == "ArrowRight" ? 1 : -1)
    : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  items[clamp(i < 0 ? 0 : i + step, 0, items.length - 1)].focus({ preventScroll: true });
}, true);

addEventListener("resize", () => placePick(), { passive: true });
addEventListener("scroll", () => placePick(), { passive: true, capture: true });


/* --- Поле «При участии» (приглашённые исполнители трека, feat.) ---
 * Имена через запятую. Подсказки — исполнители каталога для имени, которое вводится сейчас
 * (между запятыми у курсора), без основного исполнителя и уже вписанных. Имя, которого в каталоге
 * нет, сервер заведёт новым исполнителем (TrackFeats.ReplaceAsync).
 */

const FEAT_SUGGESTIONS = 8;

function featField(value) {
  return `<div class="fld">${t("При участии")}<div class="fti">` +
    `<input name="ft" autocomplete="off" value="${esc(value)}" placeholder="${t("Имена через запятую")}" aria-label="${t("При участии")}">` +
    `<div class="cbl" hidden></div></div><small>${t("Кого нет в каталоге, сайт добавит новым исполнителем")}</small></div>`;
}

/** Имена из поля: через запятую, без пустых. Повторы и основного исполнителя убирает сервер. */
const featNames = value => String(value || "").split(",").map(s => s.trim()).filter(Boolean);

/** Границы имени, которое сейчас под курсором: от запятой до запятой. */
function featSegment(input) {
  const v = input.value, caret = input.selectionStart ?? v.length;
  const start = caret > 0 ? v.lastIndexOf(",", caret - 1) + 1 : 0;
  const comma = v.indexOf(",", caret);
  const end = comma < 0 ? v.length : comma;
  return { start, end, text: v.slice(start, end).trim() };
}

/** Основной исполнитель трека в форме: выбранный исполнитель, иначе исполнитель выбранного альбома. */
function featMainArtist(form) {
  const ar = form && form.querySelector("input[type=hidden][name=ar]");
  if (ar && +ar.value) return +ar.value;
  const al = form && form.querySelector("input[type=hidden][name=al]");
  return al ? album(+al.value).ar || 0 : 0;
}

function featSuggest(input) {
  const list = input.parentElement.querySelector(".cbl"), q = normText(featSegment(input).text);
  if (!q) return void (list.hidden = true);
  const typed = new Set(featNames(input.value).map(normText)), main = featMainArtist(input.form);
  // сначала те, чьё имя начинается с введённого, затем остальные совпадения
  const items = AR.filter(a => a.id != main && normText(a.n).includes(q) && (normText(a.n) == q || !typed.has(normText(a.n))))
    .sort((a, b) => (+normText(b.n).startsWith(q) - +normText(a.n).startsWith(q)) || a.n.localeCompare(b.n))
    .slice(0, FEAT_SUGGESTIONS);
  list.innerHTML = items.length
    ? items.map((a, k) => `<button type="button" class="${k ? "" : "on"}" data-v="${esc(a.n)}">${esc(a.n)}</button>`).join("")
    : `<div class="cbe">${t("Нет в каталоге — будет добавлен новым исполнителем")}</div>`;
  list.hidden = false;
}

/** Подставляет выбранное имя вместо вводимого и ставит курсор за ним (после «, » — для следующего). */
function featPick(input, name) {
  const v = input.value, seg = featSegment(input);
  const head = v.slice(0, seg.start).replace(/\s+$/, ""), tail = v.slice(seg.end);
  const before = (head ? head + " " : "") + name;
  input.value = before + (tail.trim() ? tail : ", ");
  const caret = tail.trim() ? before.length : input.value.length;
  input.setSelectionRange(caret, caret);
  input.parentElement.querySelector(".cbl").hidden = true;
}

/** Клавиатура в поле «При участии». true — клавиша обработана и дальше не идёт. */
function featKeydown(e) {
  const input = e.target;
  if (!input.matches || !input.matches(".fti input")) return false;
  const list = input.parentElement.querySelector(".cbl");
  if (list.hidden) return false;   // список закрыт: Enter отправит форму, Esc закроет окно
  if (e.key == "Escape") {
    list.hidden = true;
    return true;
  }
  const buttons = [...list.querySelectorAll("button")];
  if (!buttons.length || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return false;

  e.preventDefault();
  let i = buttons.findIndex(b => b.classList.contains("on"));
  if (e.key == "Enter") {
    featPick(input, buttons[Math.max(i, 0)].dataset.v);
    return true;
  }
  if (i >= 0) buttons[i].classList.remove("on");
  i = (i + (e.key == "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[i].classList.add("on");
  buttons[i].scrollIntoView({ block: "nearest" });
  return true;
}


/* ==========================================================================
   Экраны
   Ключи V — имена экранов в S.v[0]; параметр экрана (S.v[1]) приходит аргументом.
   ========================================================================== */

/** Подборка: тег, заголовок, описание, «Слушать» и список треков (микс часа). */
const collectionPage = (tag, titleHtml, lead, ids) =>
  `<div class="v"><span class="tag">${tag}</span><h1>${titleHtml}</h1>${lead ? `<p class="lead">${lead}</p>` : ""}` +
  `<div class="row">${listenButton({ action: "playids", ids })}</div>` +
  `<div style="margin-top:24px">${trackList(ids)}</div></div>`;

/** «История» в медиатеке; дорисовывается отдельно, когда приходит с сервера (refreshHistory). */
function historyBlock() {
  const recent = S.hist.filter(id => track(id));
  if (!recent.length) return emptyNote(t("Пока пусто. Включите любой трек, и он появится здесь."));
  return `<div class="row" style="margin:-4px 0 10px"><button class="btn g" data-a="clrh">${t("Очистить историю")}</button></div>` +
    trackList(recent, { k: "hist", lim: 10 });
}


/* ==========================================================================
   Похожие исполнители (страница исполнителя)
   Считает сервер (SimilarArtists: общие слушатели, жанры, совместные треки) — один раз
   за сессию на исполнителя; секция дорисовывается, когда ответ пришёл.
   ========================================================================== */

const SIMILAR_COUNT = 12;   // два ряда карточек: первый виден сразу, второй — по «Показать ещё»

/** Похожие из каталога — без тех, кого человек попросил не рекомендовать. */
const similarArtists = id => (S.sim[id] || []).map(catalogArtist).filter(a => a && !S.noAr.has(a.id));

/** Секция «Похожие исполнители»; пустая строка, пока список не пришёл или в нём никого. */
function similarSection(id) {
  const list = similarArtists(id);
  return list.length ? `<h2>${t("Похожие исполнители")}</h2>${foldGrid("ar-sim" + id, list.map(artistCard).join(""), "", 2)}` : "";
}

/** Загружает похожих при открытии страницы исполнителя и дорисовывает секцию, если страница ещё открыта. */
async function loadSimilar(id) {
  id = +id;
  if (id in S.sim) return;
  S.sim[id] = null;   // загружается — повторно не запрашиваем
  try {
    S.sim[id] = (await api(`/artists/${id}/similar?count=${SIMILAR_COUNT}`)).artists || [];
  } catch {
    delete S.sim[id];   // нет связи — попробуем при следующем открытии
    return;
  }
  const box = $(`#mn [data-sim="${id}"]`);
  if (!box) return;
  box.innerHTML = similarSection(id);
  stagger();
  foldInit();
}


/* ==========================================================================
   Страница жанра: популярные треки, исполнители и альбомы жанра
   ========================================================================== */

/** Исполнители жанра — по прослушиваниям их треков в нём (своих и тех, где они приглашены). */
function genreArtists(name) {
  const score = new Map();
  T.forEach(x => {
    if (x.g != name) return;
    trackArtists(x).forEach(a => { if (a.id) score.set(a.id, (score.get(a.id) || 0) + 1 + (x.pc || 0)); });
  });
  return [...score].sort((a, b) => (b[1] - a[1]) || (a[0] - b[0])).map(([id]) => catalogArtist(id)).filter(Boolean);
}

/** Альбомы жанра — те, где он главный (больше всего треков), новые первыми. */
function genreAlbums(name) {
  const counts = new Map();   // альбом → жанр → число треков
  T.forEach(x => {
    if (!x.g) return;
    const byGenre = counts.get(x.al) || new Map();
    byGenre.set(x.g, (byGenre.get(x.g) || 0) + 1);
    counts.set(x.al, byGenre);
  });
  const mainGenre = id => [...counts.get(id)].sort((a, b) => b[1] - a[1])[0][0];
  return albumsByDate().filter(a => counts.has(a.id) && mainGenre(a.id) == name);
}


/* ==========================================================================
   Страница пользователя: аватар, имя, дата регистрации и публичные плейлисты
   ========================================================================== */

/** Карточка пользователя с сервера (один раз за сессию); пока её нет, страница показывает то, что известно. */
async function loadPerson(id) {
  id = +id;
  if (id in S.people) return;
  S.people[id] = null;
  try {
    const u = await api("/users/" + id);
    S.people[id] = { n: u.username, img: u.avatarUrl || "", at: u.createdAt || "" };
  } catch (e) {
    if (e.status != 404) return void delete S.people[id];   // нет связи — попробуем при следующем открытии
    S.people[id] = false;
  }
  if (onView("user") && S.v[1] == id) render();
}

/** «12 ноября 2026 г.» — дата из базы в местном времени, месяц словом. */
function fmtLongDate(s) {
  const d = parseDbTime(s);
  return d ? d.toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) : "";
}


/** Формы добавления в разделе «Управление контентом». */
const ADD_FORMS = {
  ar: () => `<form class="f" data-f="addAr"><h3>${t("Добавить исполнителя")}</h3>` +
    `<label class="fld">${t("Имя")}<input name="n" required></label>` +
    `<label class="fld">${t("Описание")}<input name="d" placeholder="${t("Коротко об исполнителе")}"></label>` +
    `<label class="fld">${t("Ссылки")}<input name="l" placeholder="https://instagram.com/…"></label>` +
    `<label class="fld">${t("Ссылка на аватар в облаке")}<input name="u" type="url" placeholder="https://res.cloudinary.com/…"></label>` +
    `<button class="btn p">${t("Создать")}</button></form>`,
  al: () => `<form class="f" data-f="addA"><h3>${t("Добавить альбом")}</h3>` +
    `<label class="fld">${t("Название")}<input name="t" required></label>${combo("ar", t("Исполнитель"), "ar", 0)}` +
    `<label class="fld">${t("Дата выхода")}<input name="dt" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>` +
    `<label class="fld">${t("Ссылка на обложку в облаке")}<input name="u" type="url" placeholder="https://res.cloudinary.com/…"></label>` +
    `<p class="hint cnote">${t("Цвет альбома подберётся автоматически по обложке.")}</p>` +
    `<button class="btn p">${t("Создать")}</button></form>`,
  tr: () => `<form class="f" data-f="addT"><h3>${t("Добавить трек")}</h3>` +
    `<label class="fld">${t("Название")}<input name="t" required></label>${combo("ar", t("Исполнитель"), "ar", 0)}${combo("al", t("Альбом"), "al", 0, "ar")}` +
    featField("") +
    freeCombo("g", t("Жанр"), "gen", "") +
    `<label class="fld">${t("Ссылка на аудио в облаке")}<input name="u" type="url" required placeholder="https://res.cloudinary.com/…"></label>` +
    `<button class="btn p">${t("Добавить")}</button></form>`
};

/** Заголовок списка и подсказка поиска для разделов контента (ключи для t()). */
const CONTENT_TITLES = {
  ar: ["Исполнители в базе", "Поиск исполнителя"],
  al: ["Альбомы в базе", "Поиск альбома или исполнителя"],
  tr: ["Треки в базе", "Поиск трека, исполнителя или альбома"]
};

/* ==========================================================================
   Панель модератора: статистика сайта
   Данные — GET /api/mod/stats?days=&tz= (Services/SiteStats.cs). Отчёт за последние
   7/30/90 дней в сравнении с предыдущим таким же периодом; дни и часы — в местном
   времени модератора. Графики — обычная разметка: столбики и ячейки с data-tip,
   подсказку при наведении показывает statTip (см. обработчики в конце файла).
   ========================================================================== */

/** Периоды отчёта, дней. */
const STAT_PERIODS = [7, 30, 90];

/** Дни недели с понедельника; номер — как в strftime('%w') (0 — воскресенье). */
const STAT_WEEK = [[1, "Пн"], [2, "Вт"], [3, "Ср"], [4, "Чт"], [5, "Пт"], [6, "Сб"], [0, "Вс"]];

/**
 * Загружает отчёт за выбранный период. Прежний отчёт остаётся на экране, пока не придёт новый
 * (при смене периода он приглушён — statsBody): страница не схлопывается в «Загрузка…» и не
 * вырастает обратно, а случайная перерисовка посреди загрузки не показывает пустую вкладку.
 */
async function loadStats() {
  if (S.role != "mod") return;
  const days = S.statDays, tz = -new Date().getTimezoneOffset();
  try {
    const data = await api(`/mod/stats?days=${days}&tz=${tz}`);
    if (days != S.statDays) return;   // пока грузилось, выбрали другой период — его отчёт уже в пути
    S.stats = data;
  } catch (e) {
    if (days != S.statDays) return;
    toast(e.message);
    S.stats = { error: true };
  }
  if (onView("mod") && S.mt == "stats") render();
}

const fmtCount = n => new Intl.NumberFormat(locale()).format(n);
const fmtShare = (part, whole) => whole ? Math.round(part / whole * 100) + "%" : "—";

/**
 * Изменение к прошлому периоду: «▲ 12%», «▼ 5%», «новое» (раньше было 0) или ничего.
 * Цвет — только у стрелки, сам текст остаётся обычным.
 */
function statDelta(cur, prev) {
  if (!prev) return cur ? `<span class="sdl up">${t("новое")}</span>` : "";
  const pct = Math.round((cur - prev) / prev * 100);
  if (!pct) return `<span class="sdl">0%</span>`;
  return `<span class="sdl ${pct > 0 ? "up" : "down"}"><i>${pct > 0 ? "▲" : "▼"}</i>${Math.abs(pct)}%</span>`;
}

/** Плитка показателя: подпись, крупное значение, изменение, пояснение снизу и подсказка при наведении. */
const statTile = (label, value, delta = "", note = "", tip = "") =>
  `<div class="stile"${tip ? ` data-tip="${esc(tip)}"` : ""}><small>${label}</small><b>${value}</b>` +
  (delta || note ? `<p>${delta}${note ? `<span>${note}</span>` : ""}</p>` : "") + `</div>`;

/** Плитки «Слушают»: объём и охват прослушиваний за период. */
function statListenTiles(k) {
  const perListener = (plays, listeners) => listeners ? plays / listeners : 0;
  const ppl = perListener(k.plays.cur, k.listeners.cur), pplPrev = perListener(k.plays.prev, k.listeners.prev);
  return `<div class="stiles">` +
    statTile(t("Прослушивания"), fmtCount(k.plays.cur), statDelta(k.plays.cur, k.plays.prev)) +
    statTile(t("Время прослушивания"), fmtLong(k.seconds.cur), statDelta(k.seconds.cur, k.seconds.prev)) +
    statTile(t("Слушатели"), fmtCount(k.listeners.cur), statDelta(k.listeners.cur, k.listeners.prev),
      k.guests ? t("из них гостей: {n}", { n: fmtCount(k.guests) }) : "",
      t("Уникальные люди, которые дослушали хотя бы один трек: аккаунты и гости (каждый браузер гостя — один человек).")) +
    statTile(t("Слушателей в день"), fmtCount(k.avgDaily), "",
      t("регулярность {n}", { n: Math.round(k.stickiness * 100) + "%" }),
      t("Сколько людей слушает музыку в среднем за день. Регулярность — какая это доля от всех слушателей периода: чем она выше, тем чаще люди возвращаются.")) +
    statTile(t("Прослушиваний на слушателя"), ppl.toLocaleString(locale(), { maximumFractionDigits: 1 }),
      statDelta(Math.round(ppl * 10), Math.round(pplPrev * 10))) +
    `</div>`;
}

/** Плитки «Сообщество»: новые люди, лайки и плейлисты за период. */
function statCommunityTiles(k) {
  return `<div class="stiles">` +
    statTile(t("Новые пользователи"), fmtCount(k.newUsers.cur), statDelta(k.newUsers.cur, k.newUsers.prev),
      k.newUsers.cur ? t("слушали музыку: {n}", { n: fmtShare(k.activated, k.newUsers.cur) }) : "",
      t("Регистрации за период и доля новичков, которые дослушали хотя бы один трек.")) +
    statTile(t("Лайки"), fmtCount(k.likes.cur), statDelta(k.likes.cur, k.likes.prev), "",
      t("Треки, альбомы, исполнители и плейлисты, добавленные в медиатеку.")) +
    statTile(t("Новые плейлисты"), fmtCount(k.playlists.cur), statDelta(k.playlists.cur, k.playlists.prev)) +
    `</div>`;
}

/** Раздел статистики: заголовок с пояснением и содержимое — так длинная страница читается по частям. */
const statSection = (title, note, body) =>
  `<section class="ssec"><div class="ssh"><h2>${title}</h2>${note ? `<small>${note}</small>` : ""}</div>${body}</section>`;

/** «Красивый» верх шкалы: 1, 2 или 5 × 10ⁿ, не меньше максимума. */
function niceMax(max) {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  return [1, 2, 5, 10].map(m => m * p).find(v => v >= max);
}

const fmtStatDay = (d, opt) => new Date(d + "T12:00:00").toLocaleDateString(locale(), opt);

/** Прослушивания по дням: столбики, подсказка с датой, слушателями и регистрациями. */
function statDaily(daily) {
  const top = niceMax(Math.max(...daily.map(x => x.plays)));
  // подписи дат — примерно через равные промежутки, не больше пяти; рядом с последней не ставим
  const step = Math.ceil(daily.length / 4), last = daily.length - 1;
  const bars = daily.map((x, i) => {
    const tip = [fmtStatDay(x.d, { weekday: "short", day: "numeric", month: "long" }),
      t("Прослушивания") + ": " + fmtCount(x.plays), t("Слушатели") + ": " + fmtCount(x.listeners),
      ...(x.users ? [t("Новые пользователи") + ": " + fmtCount(x.users)] : [])].join("\n");
    const label = i == last || (i % step == 0 && last - i >= step * .6) ? fmtStatDay(x.d, { day: "numeric", month: "short" }) : "";
    return `<div class="sbar" data-tip="${esc(tip)}"><i style="height:${x.plays / top * 100}%"></i>` +
      `<span>${esc(label)}</span></div>`;
  }).join("");
  const grid = [top, top / 2, 0].map(v => `<span>${fmtCount(v)}</span>`).join("");
  return `<div class="schart"><div class="saxis">${grid}</div><div class="sbars">${bars}</div></div>`;
}

/** Когда слушают: дни недели × часы, яркость ячейки — доля от самого активного часа. */
function statHeat(heat) {
  const cells = new Map(heat.map(([dow, hour, n]) => [dow * 24 + hour, n]));
  const max = Math.max(1, ...cells.values());
  const rows = STAT_WEEK.map(([dow, name]) => `<span class="shd">${t(name)}</span>` +
    Array.from({ length: 24 }, (_, h) => {
      const n = cells.get(dow * 24 + h) || 0;
      const tip = `${t(name)}, ${pad2(h)}:00–${pad2((h + 1) % 24)}:00\n${t("Прослушивания")}: ${fmtCount(n)}`;
      return `<i data-tip="${esc(tip)}" style="--v:${n ? (.15 + .85 * n / max).toFixed(2) : 0}"></i>`;
    }).join("")).join("");
  const hours = [0, 6, 12, 18].map(h => `<span style="grid-column:${h + 2}">${pad2(h)}</span>`).join("");
  return `<div class="sheat">${rows}<span></span>${hours}</div>` +
    `<div class="slegend"><span>${t("меньше")}</span><i></i><span>${t("больше")}</span></div>`;
}

/** Доли жанров в прослушиваниях периода. */
function statGenres(genres, total) {
  const top = Math.max(1, ...genres.map(g => g.plays));
  return `<ul class="sgen">` + genres.map(g =>
    `<li data-tip="${esc(`${g.name || t("Без жанра")}\n${t("Прослушивания")}: ${fmtCount(g.plays)}`)}">` +
    `<span>${esc(g.name || t("Без жанра"))}</span><i><b style="width:${g.plays / top * 100}%"></b></i>` +
    `<em>${fmtShare(g.plays, total)}</em></li>`).join("") + `</ul>`;
}

/** Обложка или аватар в строке топа; без картинки — градиент в цвете обложки. */
const statThumb = (img, pair) =>
  `<span class="sth"${styleAttr("background-image:" + (img ? cssUrl(sized(img, 96)) + "," : "") + `linear-gradient(135deg,${pair[0]},${pair[1]})`)}></span>`;

/** Строка топа: место, картинка, название, подпись и число прослушиваний; нажатие открывает страницу. */
const statTopRow = (i, type, id, thumb, title, sub, row) =>
  `<li><button data-a="open" data-t="${type}" data-id="${id}"><em>${i + 1}</em>${thumb}` +
  `<span class="stx"><b>${esc(title)}</b><small>${esc(sub)}</small></span>` +
  `<span class="snum"><b>${fmtCount(row.plays)}</b><small>${t("слуш.: {n}", { n: fmtCount(row.listeners) })}</small></span></button></li>`;

function statTops(st) {
  const tracks = st.topTracks.map(r => ({ r, x: track(r.id) })).filter(o => o.x);
  const artists = st.topArtists.map(r => ({ r, a: AR.find(a => a.id == r.id) })).filter(o => o.a);
  const list = rows => rows.length ? `<ol class="stop">${rows.join("")}</ol>` : emptyNote(t("Нет данных за этот период."));
  return statCard(t("Топ треков"), list(tracks.map(({ r, x }, i) => {
      const a = album(x.al);
      return statTopRow(i, "al", x.al, statThumb(a.img, a.c), x.t, artistLine(x), r);
    }))) +
    statCard(t("Топ исполнителей"), list(artists.map(({ r, a }, i) =>
      statTopRow(i, "ar", a.id, statThumb(a.pic, a.c), a.n, fmtListeners(a.ml), r))));
}

const statCard = (title, body, cls = "") => `<section class="scard${cls ? " " + cls : ""}"><h2>${title}</h2>${body}</section>`;

/**
 * Строка «Состояние сайта»; action — куда перейти, если число требует внимания; cls — класс строки
 * (у обратной связи — цвет её типа, как в самой вкладке «Обратная связь»).
 */
const statFact = (label, value, action = "", warn = false, cls = "") => action && warn
  ? `<li class="warn${cls ? " " + cls : ""}"><button data-a="${action[0]}" data-id="${action[1]}"><span>${label}</span><b>${value}</b></button></li>`
  : `<li${cls ? ` class="${cls}"` : ""}><span>${label}</span><b>${value}</b></li>`;

function statTotals(x) {
  const group = (title, items) => `<div class="sgrp"><h3>${title}</h3><ul class="sfacts">${items.join("")}</ul></div>`;
  return `<div class="stotals">` +
    group(t("Каталог"), [
      statFact(t("Исполнители"), fmtCount(x.artists)),
      statFact(t("Альбомы"), fmtCount(x.albums)),
      statFact(t("Треки"), fmtCount(x.tracks)),
      statFact(t("Общая длительность"), fmtLong(x.catalogSeconds)),
      statFact(t("Без аудиофайла"), fmtCount(x.noAudio), ["statgo", "audio"], x.noAudio > 0),
      statFact(t("Ни разу не дослушаны"), fmtCount(x.neverPlayed))]) +
    group(t("Пользователи"), [
      statFact(t("Всего"), fmtCount(x.users)),
      statFact(t("Модераторы"), fmtCount(x.moderators)),
      statFact(t("Заблокированы"), fmtCount(x.banned), ["mt", "users"], x.banned > 0)]) +
    group(t("Плейлисты"), [
      statFact(t("Всего"), fmtCount(x.playlists)),
      statFact(t("Публичные"), fmtCount(x.publicPlaylists)),
      statFact(t("Приватные"), fmtCount(x.privatePlaylists)),
      statFact(t("Скрытые"), fmtCount(x.hiddenPlaylists)),
      statFact(t("Заявки на разблокировку"), fmtCount(x.appeals), ["mt", "pls"], x.appeals > 0)]) +
    group(t("Обратная связь"), [
      statFact(t("Новые идеи"), fmtCount(x.ideas), ["mt", "fb"], x.ideas > 0, "fk fbi-idea"),
      statFact(t("Новые проблемы"), fmtCount(x.bugs), ["mt", "fb"], x.bugs > 0, "fk fbi-bug"),
      statFact(t("Запросы на добавление музыки"), fmtCount(x.requests), ["mt", "fb"], x.requests > 0, "fk fbi-request"),
      statFact(t("Код не пришёл"), fmtCount(x.codes || 0), ["mt", "fb"], x.codes > 0, "fk fbi-code")]) +
    `</div>`;
}

/**
 * Содержимое вкладки «Статистика» (под заголовком и вкладками панели). Показатели разложены
 * по разделам с заголовками: «Слушают», «Сообщество», «Когда и что слушают», «Лидеры периода»,
 * «Состояние сайта» — сверху вниз от главного к справочному.
 */
function statsBody() {
  const seg = STAT_PERIODS.map(d =>
    `<button class="${S.statDays == d ? "on" : ""}" data-a="statdays" data-id="${d}">${t("{n} дней", { n: d })}</button>`).join("");
  const st = S.stats;
  const head = `<div class="shead"><div class="seg sper" role="group" aria-label="${t("Период")}">${seg}</div>` +
    (st && !st.error ? `<small class="snote">${t("Изменения — по сравнению с предыдущими {n} дн.", { n: st.days })}</small>` : "") + `</div>`;
  if (!st) return head + `<p class="skel">${t("Загрузка…")}</p>`;
  if (st.error) return head + emptyNote(t("Не удалось загрузить статистику."));

  // отчёт за другой период ещё в пути — прежний остаётся на месте, приглушённый; когда новый придёт,
  // разделы плавно возвращают яркость (undim), а не появляются заново
  const busy = st.days != S.statDays, undim = !busy && S.statsDim;
  S.statsDim = busy;
  const k = st.kpi, quiet = !k.plays.cur, none = emptyNote(t("Нет данных за этот период."));
  return head + `<div class="sbody${busy ? " busy" : undim ? " undim" : ""}"${busy ? ` aria-busy="true"` : ""}>` +
    statSection(t("Слушают"), t("Сколько музыки звучало и сколько людей её слушали."),
      statListenTiles(k) + statCard(t("Прослушивания по дням"), quiet ? none : statDaily(st.daily), "wide")) +
    statSection(t("Сообщество"), t("Новые люди, лайки и плейлисты."), statCommunityTiles(k)) +
    statSection(t("Когда и что слушают"), "", `<div class="sgrid">` +
      statCard(t("Когда слушают"), quiet ? none : statHeat(st.heat)) +
      statCard(t("Жанры"), quiet ? none : statGenres(st.genres, k.plays.cur)) + `</div>`) +
    statSection(t("Лидеры периода"), "", `<div class="sgrid">${statTops(st)}</div>`) +
    statSection(t("Состояние сайта"), t("Всё на сайте сейчас, без учёта периода. Подсвеченные числа ждут внимания — нажмите, чтобы перейти."),
      statTotals(st.totals)) + `</div>`;
}

/* --- Подсказка при наведении на столбики, ячейки и строки с data-tip --- */

function statTip(target) {
  let tip = $("#stt");
  if (!target) {
    if (tip) tip.hidden = true;
    return;
  }
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "stt";
    tip.setAttribute("role", "tooltip");
    document.body.append(tip);
  }
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const r = target.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = clamp(r.left + r.width / 2 - w / 2, 8, innerWidth - w - 8) + "px";
  tip.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + "px";
}

document.addEventListener("pointerover", e => {
  const el = e.target instanceof Element ? e.target.closest("#mn [data-tip]") : null;
  statTip(el);
});
addEventListener("scroll", () => statTip(null), { passive: true });


const V = {
  home() {
    if (!T.length && !AL.length) {
      return `<div class="v"><h1>${t("Пока пусто")}</h1><p class="lead">${t("В каталоге ещё нет музыки. Её можно добавить в панели модератора.")}</p></div>`;
    }
    const forYou = S.rec ? S.rec.forYou : [];
    // «Популярное сейчас» от сервера: разные слушатели за две недели, свежие весомее
    const popular = S.rec && S.rec.popular.length ? S.rec.popular : popularTracks(6);
    const newPlaylists = visiblePlaylists()
      .filter(p => p.uid != S.userId && !p.h && !p.priv)
      .sort((x, y) => String(y.ca).localeCompare(String(x.ca)) || (y.id - x.id))
      .slice(0, 10);
    const section = (show, title, html) => show ? `<h2>${title}</h2>${html()}` : "";

    return `<div class="v">${bento()}` +
      section(forYou.length, t("Специально для вас"), () => trackList(forYou, { k: "foryou", lim: 5 })) +
      section(AR.length, t("Рекомендуемые исполнители"), () => foldGrid("home-ar", recArtists().slice(0, 12).map(artistCard).join(""), "", 2)) +
      section(AL.length, t("Новые релизы"), () => foldGrid("home-al", albumsByDate().slice(0, 12).map(albumCard).join(""), "", 2)) +
      section(popular.length, t("Популярное"), () => trackList(popular, { k: "pop", lim: 6 })) +
      section(newPlaylists.length, t("Новые подборки"), () => foldGrid("home-pl", newPlaylists.map(playlistCard).join(""), "", 2)) +
      section(genres().length, t("Рекомендуемые жанры"), () => foldGrid("home-gen", genreMosaic(recGenres().slice(0, 8)), "gmos", 2, 4)) +
      `</div>`;
  },

  artist(id) {
    const a = artist(id);
    if (!a.id) return V.home();
    const links = [...a.links.matchAll(/https?:\/\/[^\s,;]+/g)].map(([url]) => {
      let label = url;
      try { label = new URL(url).hostname.replace(/^www\./, ""); } catch { }
      return `<span class="tag"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a></span>`;
    }).join("");
    const head = pageHead({
      id, pair: a.c, img: a.pic, round: true, zoom: true, big: true,
      inner: `<span class="tag">${t("Исполнитель")}</span>${pageTitle(a.n)}<p class="lead" data-ml="${id}">${fmtListeners(a.ml)}</p>` +
        `<div class="row">${playButton("ar", id, a.c)}${likeButton("ar", id, a.c)}` +
        `<button class="ic mn" data-a="radio" data-id="ar${id}" aria-label="${t("Радио по исполнителю")}" title="${t("Радио по исполнителю")}">${icon("radio")}</button>` +
        `<button class="ic mn" data-a="arm" data-id="${id}" aria-label="${t("Меню исполнителя")}" title="${t("Ещё")}">${icon("dots")}</button>` +
        `${links}</div>`
    });
    // «Треки» — свои и с его участием одним списком. У исполнителя, который пока только приглашённый
    // (своих альбомов нет), пустой раздел «Альбомы» не показываем
    const ids = artistTracks(id), albums = albumsByDate().filter(x => x.ar == id);
    return `<div class="v">${head}` +
      (a.desc ? `<p class="lead" style="margin:0 0 6px;max-width:70ch">${esc(a.desc)}</p>` : "") +
      `<h2>${t("Треки")}</h2>${trackList(ids, { k: "ar-tr" + id, lim: 6 })}` +
      (albums.length || !ids.length ? `<h2>${t("Альбомы")}</h2>${foldGrid("ar-al" + id, albums.map(albumCard).join(""), "g5")}` : "") +
      `<div data-sim="${id}">${similarSection(id)}</div></div>`;
  },

  album(id) {
    const a = album(id);
    if (!a.id) return V.home();
    const performer = artist(a.ar), ids = tracksOf("al", id), minutes = Math.max(1, Math.round(albumDuration(id) / 60));
    const sortable = S.role == "mod" && ids.length > 1;   // модератор меняет порядок перетаскиванием (SORT_HANDLERS.al)
    const more = albumsByDate().filter(x => x.ar == a.ar && x.id != a.id);
    const head = pageHead({
      id, pair: a.c, img: a.img, zoom: true, big: true,
      inner: `<span class="tag">${t("Альбом")}${a.y ? " · " + a.y : ""}</span>${pageTitle(a.n)}` +
        `<p class="lead"><a href="#" data-a="open" data-t="ar" data-id="${performer.id}" style="color:inherit">${esc(performer.n)}</a>` +
        ` · ${nTracks(ids.length)}${ids.length ? ", " + minutes + t(" мин") : ""}</p>` +
        `<div class="row">${playButton("al", id, a.c)}${likeButton("al", id, a.c)}` +
        `<button class="ic mn" data-a="alm" data-id="${id}" aria-label="${t("Меню альбома")}" title="${t("Ещё")}">${icon("dots")}</button></div>`
    });
    return `<div class="v">${head}${trackList(ids, { nc: 1, sort: sortable ? "al" : "" })}` +
      (sortable ? t('<p class="hint">Порядок треков можно менять перетаскиванием.</p>') : "") +
      (more.length ? `<h2 class="far">${t("Другие альбомы исполнителя")}</h2>${foldGrid("al-more" + id, more.map(albumCard).join(""), "g5")}` : "") +
      `</div>`;
  },

  pl(id) {
    const p = playlist(id);
    if (!p) return V.home();
    const own = p.uid == S.userId && loggedIn(), mod = S.role == "mod" && !own;
    const tag = p.h ? (own ? t("Заблокирован модератором") : t("Скрыт модератором"))
      : p.priv ? t("Приватный плейлист") : own ? t("Плейлист") : t("Публичный плейлист");
    // автор — с аватаром: своему — «Ваш плейлист», чужой — ссылка на страницу автора
    const author = own ? `<span class="pauth">${avatarHtml(S.avatar, S.name)}${t("Ваш плейлист")}</span>`
      : `<a class="pauth" href="#" data-a="user" data-id="${p.uid}">${avatarHtml(p.oa, p.o)}<span>${esc(p.o)}</span></a>`;
    const buttons = listenButton({ type: "pl", id }) +
      (!own && !p.h && !p.priv ? likeButton("pl", id) : "") +
      `<button class="ic mn" data-a="plm" data-id="${id}" aria-label="${t("Меню плейлиста")}" title="${t("Ещё")}">${icon("dots")}</button>` +
      (mod ? `<button class="btn ${p.h ? "p" : "g"}" data-a="hide" data-id="${id}">${p.h ? t("Показать") : t("Скрыть контент")}</button>` +
        (p.h && p.req ? `<button class="btn g" data-a="rjct" data-id="${id}">${t("Отклонить заявку")}</button>` : "") +
        `<button class="btn d" data-a="delpub" data-id="${id}">${t("Удалить")}</button>` : "");
    const head = pageHead({
      id, pair: playlistPair(p), img: playlistCover(p),
      inner: `<span class="tag${p.h ? " bad" : ""}">${tag}</span>${pageTitle(p.n)}<p class="lead">${author} · ${nTracks(p.tr.length)}</p>` +
        (p.ds ? `<p class="hint" style="padding:0 0 10px;max-width:60ch">${esc(p.ds)}</p>` : "") +
        `<div class="row">${buttons}</div>`
    });
    const hint = !own ? ""
      : p.tr.length ? t('<p class="hint">Порядок треков можно менять перетаскиванием.</p>')
      : t('<p class="hint">Добавьте треки через меню «⋯» рядом с любым треком.</p>');
    return `<div class="v">${head}${hiddenNotice(p, own, mod)}${trackList(p.tr, { rm: own, sort: own ? "pl" : "" })}${hint}</div>`;
  },

  queue() { return queuePage(); },

  hour() {
    const ids = S.rec ? S.rec.forHour : [];
    if (!ids.length) return V.home();
    return collectionPage(t("Подборка на этот час"), hourMix().n,
      `${nTracks(ids.length)} ${t("с учётом того, что вы слушаете в это время суток. Список обновляется каждый час.")}`, ids);
  },

  /** Подборка из витрины поиска (MIXES): «Специально для вас», «Популярное сейчас», «Новинки». */
  mix(id) {
    const m = Object.prototype.hasOwnProperty.call(MIXES, id) ? MIXES[id] : null;
    if (!m) return V.search("");
    const ids = playable(m.ids());
    return collectionPage(t("Подборка"), esc(t(m.title)), `${nTracks(ids.length)}. ${t(m.lead)}`, ids);
  },

  genre(name) {
    const ids = T.filter(x => x.g == name).sort(byPlays).map(x => x.id);
    const artists = genreArtists(name), albums = genreAlbums(name), pair = genreColor(name);
    const head = pageHead({
      id: fnv1a("genre" + name), pair, img: "",
      inner: `<span class="tag">${t("Жанр")}</span>${pageTitle(name)}<p class="lead">${nTracks(ids.length)} · ${nArtists(artists.length)}</p>` +
        `<div class="row">${listenButton({ action: "playids", ids, pair })}</div>`
    });
    return `<div class="v">${head}` +
      `<h2>${t("Популярные треки")}</h2>${trackList(ids, { k: "gen-tr", lim: 10 })}` +
      (artists.length ? `<h2>${t("Исполнители")}</h2>${foldGrid("gen-ar", artists.map(artistCard).join(""), "", 2)}` : "") +
      (albums.length ? `<h2>${t("Альбомы")}</h2>${foldGrid("gen-al", albums.map(albumCard).join(""), "g5")}` : "") +
      `</div>`;
  },

  user(id) {
    id = +id;
    const u = S.people[id], own = loggedIn() && id == S.userId;
    if (u === false) return `<div class="v"><h1>${t("Пользователь не найден")}</h1><p class="lead">${t("Возможно, аккаунт удалён.")}</p></div>`;
    const lists = PL.filter(p => p.uid == id && !p.priv && !p.h);
    // пока карточка не пришла — имя и аватар из своего профиля или из плейлистов автора
    const name = u ? u.n : own ? S.name : (PL.find(p => p.uid == id) || {}).o || "";
    const img = u ? u.img : own ? S.avatar : "";
    const since = u && u.at ? t("На Echo с {date}", { date: fmtLongDate(u.at) }) : "";
    const head = pageHead({
      id, pair: coverPair(img, "", "u" + id + name), img, round: true, zoom: !!img, letter: name[0] || "",
      inner: `<span class="tag">${own ? t("Ваша страница") : t("Пользователь")}</span>${pageTitle(name || "…")}` +
        `<p class="lead">${[since, nPlaylists(lists.length)].filter(Boolean).join(" · ")}</p>`
    });
    return `<div class="v">${head}<h2>${t("Плейлисты")}</h2>` +
      (lists.length ? foldGrid("u-pl" + id, lists.map(playlistCard).join(""), "g5")
        : emptyNote(own ? t("Здесь появятся ваши публичные плейлисты. Приватные видите только вы.") : t("Публичных плейлистов пока нет."))) +
      (own ? `<p class="hint">${t("Так вашу страницу видят другие: имя, аватар, дата регистрации и публичные плейлисты.")}</p>` : "") +
      `</div>`;
  },

  search(q) {
    return `<div class="v"><h1>${t("Поиск")}</h1><label class="sbox">${icon("srch")}` +
      `<input id="sq" type="search" placeholder="${t("Трек, альбом, исполнитель, плейлист")}" autocomplete="off" value="${esc(q || "")}" aria-label="${t("Поиск по медиатеке")}"></label>` +
      `<div id="sres">${searchBody(q)}</div></div>`;
  },

  lib() {
    const signedIn = loggedIn(), favorites = likedTracks(), albums = likedAlbums(), artists = likedArtists();
    const loginPrompt = what => `<p class="empty">${t("Войдите, чтобы")} ${what}.</p>` +
      `<div class="row" style="margin-top:6px"><button class="btn p" data-a="login">${t("Войти")}</button></div>`;

    const tracksBlock = !signedIn ? loginPrompt(t("сохранять любимые треки, альбомы и исполнителей"))
      : favorites.length ? trackList(favorites, { k: "fav", lim: 6 })
      : emptyNote(t("Пока нет любимых треков. Нажмите на сердечко рядом с треком."));
    const cardsBlocks = !signedIn ? "" :
      `<h2>${t("Альбомы")}</h2>` + (albums.length ? foldGrid("lib-al", albums.map(albumCard).join(""), "g5") : emptyNote(t("Пока нет альбомов. Нажмите на сердечко на странице альбома."))) +
      `<h2>${t("Исполнители")}</h2>` + (artists.length ? foldGrid("lib-ar", artists.map(artistCard).join(""), "g5") : emptyNote(t("Пока нет исполнителей. Нажмите на сердечко на странице исполнителя.")));
    return `<div class="v">${libraryBanner(favorites, albums, artists)}` +
      `<h2 style="margin-top:30px">${t("Треки")}</h2>${tracksBlock}${cardsBlocks}` +
      `<h2>${t("Плейлисты")}</h2>${signedIn ? `<div id="lpl">${libraryPlaylists()}</div>` : loginPrompt(t("создавать плейлисты и сохранять чужие"))}` +
      `<h2>${t("История")}</h2><div id="lhist">${historyBlock()}</div></div>`;
  },

  err() {
    return `<div class="v errp"><h1>${t("Нет связи с сервером")}</h1><p class="lead">${esc(tMsg(S.err))}</p>` +
      `<p class="hint" style="padding:12px 0 0">${t("Адрес сервера:")} ${esc(API_ORIGIN)}</p><button class="cta" data-a="retry">${t("Повторить")}</button></div>`;
  },

  mod() {
    if (S.role != "mod") return V.home();
    const tab = (id, ico, title) => `<button class="${S.mt == id ? "on" : ""}" data-a="mt" data-id="${id}" role="tab" aria-selected="${S.mt == id}">${icon(ico)}<span>${title}</span></button>`;
    const fbCount = S.fb ? S.fb.openCount : 0;
    const head = `<h1>${t("Панель модератора")}</h1><div class="tabs mtabs" role="tablist">${tab("stats", "chart", t("Статистика"))}${tab("users", "users", t("Пользователи"))}` +
      `${tab("pls", "plist", t("Плейлисты"))}${tab("cont", "disc", t("Управление контентом"))}` +
      tab("fb", "chat", `${t("Обратная связь")}${fbCount ? ` <span class="cnt">${fbCount}</span>` : ""}`) + `</div>`;
    const search = (k, placeholder) => `<label class="sbox msb">${icon("srch")}` +
      `<input type="search" data-ms="${k}" placeholder="${placeholder}" value="${esc(S.mq[k] || "")}" autocomplete="off" aria-label="${placeholder}"></label>`;

    if (S.mt == "stats") return `<div class="v">${head}${statsBody()}</div>`;

    if (S.mt == "users") {
      if (!S.users) return `<div class="v">${head}<p class="skel">${t("Загрузка…")}</p></div>`;
      return `<div class="v">${head}<p class="lead" style="margin:0;max-width:70ch">${t("Блокировка сразу выводит человека из аккаунта и закрывает вход до конца срока; он видит причину.")} ` +
        `${t("Удалённый аккаунт восстановить нельзя.")}</p>${search("users", t("Поиск по имени или почте"))}<div id="mres">${modBody("users")}</div></div>`;
    }

    if (S.mt == "pls") {
      return `<div class="v">${head}<p class="lead" style="margin:0;max-width:70ch">${t("Скрытый плейлист видят только его владелец и модераторы.")} ` +
        `${t("Владелец получает причину и может подать заявку на разблокировку.")}</p>${search("pls", t("Поиск по названию или имени владельца"))}<div id="mres">${modBody("pls")}</div></div>`;
    }

    if (S.mt == "fb") {
      const seg = (id, title, n) => `<button class="${S.fbv == id ? "on" : ""}" data-a="fbv" data-id="${id}">${title}${n != null ? ` <span>${n}</span>` : ""}</button>`;
      return `<div class="v">${head}<p class="lead" style="margin:0;max-width:70ch">${t("Идеи, сообщения о проблемах и запросы на добавление музыки от пользователей.")}` +
        `${t("Нажмите на начало сообщения, чтобы прочитать его целиком.")}</p>` +
        `<div class="seg fbseg" role="group" aria-label="${t("Раздел")}">${seg("open", t("Новые"), fbCount)}${seg("done", t("Учтённые"), S.fb ? S.fb.doneCount : null)}</div>` +
        `${search("fb", t("Поиск по имени или тексту"))}<div id="mres">${modBody("fb")}</div></div>`;
    }

    // Каталог: разделы стоят справа вертикально, на узком экране — строкой сверху
    const sub = (id, title) => `<button class="${S.ct == id ? "on" : ""}" data-a="ctab" data-id="${id}">${title}</button>`;
    const [listTitle, placeholder] = CONTENT_TITLES[S.ct].map(s => t(s));
    return `<div class="v">${head}<div class="mlay">` +
      `<div class="stabs msub mvert" role="tablist" aria-orientation="vertical">${sub("ar", t("Исполнители"))}${sub("al", t("Альбомы"))}${sub("tr", t("Треки"))}</div>` +
      `<div class="mmain"><div class="mform">${ADD_FORMS[S.ct]()}</div>${S.ct == "tr" ? audioCheckBox() : ""}` +
      `<h2>${listTitle}</h2>${search(S.ct, placeholder)}<div id="mres">${modBody(S.ct)}</div></div></div></div>`;
  }
};


/* ==========================================================================
   Медиатека
   ========================================================================== */

const likedTracks = () => [...S.liked].filter(id => track(id));
const likedAlbums = () => [...S.alLiked].map(album).filter(a => a.id);
const likedArtists = () => [...S.arLiked].map(artist).filter(a => a.id);
/** Понравившиеся чужие плейлисты, которые всё ещё публичны. */
const likedPlaylists = () => [...S.plLiked].map(playlist).filter(p => p && p.uid != S.userId && !p.h && !p.priv);

/** Сердце для обложки медиатеки (24 × 24, центр — 12; 12,3): симметричное, с мягкими «плечами» и кончиком. */
const HEART_PATH = "M12 20.8C9.6 19.1 2.6 14.2 2.6 8.7 2.6 5.9 4.8 3.8 7.4 3.8c1.9 0 3.6 1.1 4.6 2.8 1-1.7 2.7-2.8 4.6-2.8 2.6 0 4.8 2.1 4.8 4.9 0 5.5-7 10.4-9.4 12.1z";

/**
 * Обложка медиатеки. Крупное сердце ровно цвета лайка в списках (--like, сплошной заливкой) сдвинуто
 * вправо и вниз и чуть наклонено — край обложки его подрезает, так живее. Вокруг — два контура
 * того же сердца, как эхо (сайт и называется Echo), а за ним — мягкое свечение и бороздки, как у
 * пластинки, с центром в сердце. Сердце нарисовано отдельно и симметрично: значок лайка рассчитан
 * на мелкий размер, а крупно его кончик выглядел бы кривовато. Обложка из CSS и SVG — одинакова у всех.
 */
const LIBRARY_COVER = (() => {
  const heart = (cls, scale) => `<path class="${cls}" transform="scale(${scale}) translate(-12 -12.3)" d="${HEART_PATH}"/>`;
  return `<div class="libcv" aria-hidden="true"><svg viewBox="0 0 100 100"><g transform="translate(63 58) rotate(-12)">` +
    heart("e2", 6.6) + heart("e1", 5.6) + heart("h", 4.5) + `</g></svg></div>`;
})();

/**
 * Шапка медиатеки — зеркало шапки альбома и плейлиста (обложка справа, см. .libhead в styles.css):
 * обложка с сердцем (LIBRARY_COVER), «Медиатека», «Ваше любимое», сколько всего сохранено и «Слушать»
 * того же красного, что сердце, — любимые треки подряд (кнопка нажата, пока они играют). Гостю — что
 * здесь будет после входа. Обложка в разметке идёт первой: на узком экране она встаёт над подписями.
 */
function libraryBanner(favorites, albums, artists) {
  const playlists = loggedIn() ? myPlaylists().length + likedPlaylists().length : 0;
  const counts = [
    favorites.length && nTracks(favorites.length),
    albums.length && albums.length + " " + plural(albums.length, t("альбом"), t("альбома"), t("альбомов")),
    artists.length && nArtists(artists.length),
    playlists && nPlaylists(playlists)
  ].filter(Boolean);
  const lead = counts.length ? counts.join(" · ")
    : t("Здесь собирается всё, что вы отмечаете сердечком: треки, альбомы, исполнители и плейлисты.");
  const play = playable(favorites).length ? `<div class="row">${listenButton({ action: "playids", ids: favorites, cls: "love" })}</div>` : "";
  return `<div class="head libhead">${LIBRARY_COVER}` +
    `<div><span class="tag">${t("Медиатека")}</span><h1>${t("Ваше любимое")}</h1><p class="lead">${lead}</p>${play}</div></div>`;
}

/** Плейлисты в медиатеке: вкладки «Ваши» и «Вам понравилось». */
function libraryPlaylists() {
  const sub = (id, title) => `<button role="tab" class="${S.lpt == id ? "on" : ""}" data-a="lptab" data-id="${id}">${title}</button>`;
  const head = `<div class="lsub" role="tablist">${sub("mine", t("Ваши"))}${sub("liked", t("Вам понравилось"))}</div>`;

  if (S.lpt == "liked") {
    const liked = likedPlaylists();
    return head + (liked.length
      ? foldGrid("lib-pll", liked.map(playlistCard).join(""), "g5")
      : emptyNote(t("Пока ничего нет. Нажмите на сердечко на странице любого публичного плейлиста, и он появится здесь.")));
  }

  const create = `<button class="card" data-a="newpl"><div class="cv plusc">${icon("plus")}</div><b>${t("Создать плейлист")}</b><small>${t("Новый, пустой")}</small></button>`;
  const mine = myPlaylists().map(p => card({
    type: "pl", id: p.id, name: p.n, pair: playlistPair(p), img: playlistCover(p),
    sub: p.h ? t("Заблокирован") : nTracks(p.tr.length) + (p.priv ? t(" · приватный") : ""), cls: p.h ? "blk" : ""
  }));
  return head + foldGrid("lib-plm", create + mine.join(""), "g5");
}


/* ==========================================================================
   Поиск
   ========================================================================== */

/** Вкладки результатов поиска: id и подпись (ключ для t()). «Всё» — понемногу из каждой категории. */
const SEARCH_TABS = [["all", "Всё"], ["gen", "Жанры"], ["ar", "Исполнители"], ["al", "Альбомы"], ["tr", "Треки"], ["pl", "Плейлисты"]];

/** Сколько треков видно в категории на вкладке «Всё» (остальные — по «Показать ещё»). */
const SEARCH_ALL_TRACKS = 5;

/** Плейлисты, которые можно найти: не скрытые и не чужие приватные. */
const searchablePlaylists = () => visiblePlaylists().filter(p => !p.h && !(p.priv && p.uid != S.userId));

/** Категории каталога для поиска: что искать и в каком тексте. name — главное поле (по нему считается точность). */
const SEARCH_SOURCES = {
  gen: { list: () => genres(), name: g => g, text: g => g },
  ar: { list: () => AR, name: a => a.n, text: a => a.n },
  al: { list: () => AL, name: a => a.n, text: a => a.n + " " + artist(a.ar).n },
  tr: { list: () => T, name: x => x.t, text: x => x.t + " " + artistLine(x) + " " + album(x.al).n },
  pl: { list: () => searchablePlaylists(), name: p => p.n, text: p => p.n + " " + (p.o || "") }
};

/** Раскладки клавиатуры: буква на той же клавише в другой раскладке («ybhdfyf» → «нирвана»). */
const LAYOUT_EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.", LAYOUT_RU = "ёйцукенгшщзхъфывапролджэячсмитьбю";

/** Запрос, набранный не в той раскладке; пустая строка, если перекладывать нечего. */
function switchLayout(query) {
  const q = query.toLowerCase();
  const [from, to] = /[a-z]/.test(q) ? [LAYOUT_EN, LAYOUT_RU] : /[а-яё]/.test(q) ? [LAYOUT_RU, LAYOUT_EN] : ["", ""];
  const out = [...q].map(ch => { const i = from.indexOf(ch); return i < 0 ? ch : to[i]; }).join("");
  return out == q ? "" : out;
}

/** Расстояние Левенштейна, но не дальше limit: для проверки «опечатка или другое слово» больше не нужно. */
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

/** Сколько опечаток прощается слову запроса: коротким — ни одной, иначе слово перестаёт что-либо значить. */
const typoLimit = token => token.length >= 8 ? 2 : token.length >= 4 ? 1 : 0;

/** Слово запроса с опечаткой похоже на начало одного из слов текста. */
function fuzzyToken(token, words) {
  const limit = typoLimit(token);
  if (!limit) return false;
  return words.some(word => [-1, 0, 1].some(d => editDistance(token, word.slice(0, token.length + d), limit) <= limit));
}

/**
 * Точность совпадения по главному полю: 4 — имя равно запросу, 3 — начинается с него,
 * 2 — с него начинается одно из слов, 1 — нашлось в другом месте (в середине слова, у исполнителя, в альбоме).
 */
function searchRank(name, query) {
  const text = searchText(name);
  if (text == query) return 4;
  if (text.startsWith(query)) return 3;
  return text.split(" ").some(word => word.startsWith(query)) ? 2 : 1;
}

/**
 * Поиск по одной категории. fuzzy — прощать опечатки. Возвращает найденное и точность каждого
 * (rank), по которой результаты потом сортируются.
 */
function searchIn(source, tokens, fuzzy) {
  const query = tokens.join(" "), found = [], rank = new Map();
  source.list().forEach(item => {
    const text = searchText(source.text(item));
    const words = fuzzy ? text.split(" ") : null;
    if (!tokens.every(token => text.includes(token) || (fuzzy && fuzzyToken(token, words)))) return;
    found.push(item);
    rank.set(item, fuzzy ? 0 : searchRank(source.name(item), query));
  });
  return { found, rank };
}

/**
 * Поиск по каталогу. Если ничего не нашлось — пробует тот же запрос в другой раскладке клавиатуры,
 * затем с опечатками. hint говорит, что именно показано: { layout: "нирвана" } или { fuzzy: true }.
 */
function searchCatalog(q) {
  const attempt = (query, fuzzy) => {
    const tokens = searchTokens(query), m = { rank: new Map() };
    Object.entries(SEARCH_SOURCES).forEach(([key, source]) => {
      const r = tokens.length ? searchIn(source, tokens, fuzzy) : { found: [], rank: new Map() };
      m[key] = r.found;
      r.rank.forEach((value, item) => m.rank.set(item, value));
    });
    m.total = Object.keys(SEARCH_SOURCES).reduce((sum, key) => sum + m[key].length, 0);
    return m;
  };

  const exact = attempt(q, false);
  if (exact.total) return exact;

  const other = switchLayout(q);
  if (other) {
    const switched = attempt(other, false);
    if (switched.total) return { ...switched, hint: { layout: other.trim() } };
  }
  const fuzzy = attempt(q, true);
  return fuzzy.total ? { ...fuzzy, hint: { fuzzy: true } } : exact;
}

/**
 * Прослушивания исполнителя, альбома и плейлиста — сумма по их трекам. Исполнителю засчитываются
 * и его треки, и те, где он приглашён.
 */
function catalogPlays() {
  const artist = new Map(), album = new Map();
  T.forEach(x => {
    [x.ar, ...featsOf(x).map(f => f.id)].forEach(id => artist.set(id, (artist.get(id) || 0) + (x.pc || 0)));
    album.set(x.al, (album.get(x.al) || 0) + (x.pc || 0));
  });
  return {
    ar: a => artist.get(a.id) || 0,
    al: a => album.get(a.id) || 0,
    pl: p => p.tr.reduce((sum, id) => sum + ((track(id) || {}).pc || 0), 0)
  };
}

/**
 * Порядок результатов: сначала точнее совпавшие (m.rank), при равенстве — по убыванию прослушиваний;
 * у исполнителя, альбома и плейлиста — сумма по их трекам.
 */
function sortByListens(m) {
  const plays = catalogPlays();
  const rank = item => (m.rank && m.rank.get(item)) || 0;
  const by = f => (a, b) => (rank(b) - rank(a)) || (f(b) - f(a)) || (a.id - b.id);
  return {
    ...m,
    gen: m.gen.slice().sort((a, b) => rank(b) - rank(a)),
    ar: m.ar.slice().sort(by(plays.ar)),
    al: m.al.slice().sort(by(plays.al)),
    tr: m.tr.slice().sort(by(x => x.pc || 0)),
    pl: m.pl.slice().sort(by(plays.pl))
  };
}

/** Результаты одной категории: сетка карточек или список треков. fold — свернуть до первого ряда (вкладка «Всё»). */
function searchCategory(key, m, fold) {
  const grid = (html, cls) => fold ? foldGrid("s-" + key, html, cls, 3) : `<div class="grid ${cls}">${html}</div>`;
  return {
    gen: () => fold ? foldGrid("s-gen", genreMosaic(m.gen, "search"), "gmos gsoft", 2, 4) : `<div class="grid gmos gsoft">${genreMosaic(m.gen, "search")}</div>`,
    ar: () => grid(m.ar.map(artistCard).join(""), "g5"),
    al: () => grid(m.al.map(albumCard).join(""), "g5"),
    tr: () => trackList(m.tr.map(x => x.id), fold ? { k: "s-tr", lim: SEARCH_ALL_TRACKS } : {}),
    pl: () => grid(m.pl.map(playlistCard).join(""), "g5")
  }[key]();
}

/**
 * Вкладка «Всё»: непустые категории друг под другом. При запросе первой идёт та, где совпадение
 * точнее (ищут «nirvana» — сначала исполнитель, ищут название трека — сначала треки).
 */
function searchAll(m, q) {
  const best = key => m[key].length ? Math.max(...m[key].map(item => (m.rank && m.rank.get(item)) || 0)) : -1;
  const keys = SEARCH_TABS.map(([key]) => key).filter(key => key != "all" && m[key].length);
  if (q) keys.sort((a, b) => best(b) - best(a));   // сортировка устойчивая: при равенстве — порядок вкладок
  const title = key => t(SEARCH_TABS.find(([k]) => k == key)[1]);
  return keys.map(key => `<h2>${title(key)}</h2>${searchCategory(key, m, true)}`).join("");
}

/** Подсказка над результатами, если показано не совсем то, что набрано. */
function searchHint(hint) {
  if (!hint) return "";
  return `<p class="hint shint">${hint.layout
    ? t("Показаны результаты по запросу «{q}».", { q: esc(hint.layout) })
    : t("Точных совпадений нет. Показано похожее.")}</p>`;
}

/**
 * Содержимое поиска. Пока запрос пуст — витрина (searchHome) без вкладок; как только в поле появился
 * текст — вкладки категорий с числом найденного и результаты.
 */
function searchBody(q) {
  q = (q || "").trim();
  if (!q) return searchHome();
  const m = sortByListens(searchCatalog(q));
  if (!SEARCH_TABS.some(([key]) => key == S.st)) S.st = "all";
  const count = key => key == "all" ? Object.keys(SEARCH_SOURCES).reduce((sum, k) => sum + m[k].length, 0) : m[key].length;
  const tabs = `<div class="stabs" role="tablist">` +
    SEARCH_TABS.map(([k, title]) => `<button role="tab" class="${S.st == k ? "on" : ""}" data-a="stab" data-id="${k}">${t(title)}<sup>${count(k)}</sup></button>`).join("") +
    `</div>`;
  const body = S.st == "all" ? searchAll(m, q) : m[S.st].length ? searchCategory(S.st, m, false) : "";
  const none = S.st == "all" ? t("Ничего не нашлось. Проверьте написание или попробуйте другое слово.")
    : t("Ничего не нашлось в этой вкладке. Проверьте написание или загляните в другие вкладки.");
  return tabs + searchHint(m.hint) + (body || emptyNote(none));
}

/* ===== Поиск: витрина до ввода запроса ===== */

/** Сколько показывать на витрине: альбомов, исполнителей, треков и плейлистов. */
const SEARCH_HOME = { al: 4, ar: 4, tr: 7, pl: 4 };

/**
 * Подборки — готовые списки треков (экран «mix»). title и lead — ключи для t(), c — цвета плитки,
 * ids — треки подборки (пустой список — плитки нет).
 */
const MIXES = {
  foryou: {
    title: "Специально для вас", lead: "Треки, которые могут вам понравиться: по тому, что вы слушаете и отмечаете сердечком.",
    sub: "По вашему вкусу", c: ["#5b7cfa", "#1c2566"],
    ids: () => S.rec ? S.rec.forYou : []
  },
  popular: {
    title: "Популярное сейчас", lead: "Что чаще всего слушают на Echo в последние недели.",
    sub: "Что слушают на Echo", c: ["#f0643c", "#62180d"],
    ids: () => S.rec && S.rec.popular.length ? S.rec.popular : popularTracks(30)
  },
  fresh: {
    title: "Новинки", lead: "Треки из самых свежих релизов каталога.",
    sub: "Из свежих релизов", c: ["#2fbf8f", "#0b4636"],
    ids: () => freshTracks(30)
  }
};

/** Треки свежих релизов: альбомы от новых к старым, внутри альбома — по порядку; не больше n. */
const freshTracks = n => albumsByDate().flatMap(a => tracksOf("al", a.id)).filter(id => canPlay(track(id))).slice(0, n);

/** Плитка подборки: подпись сверху, название, пояснение снизу; цвета — пара c. */
const mixTile = (action, id, small, title, sub, pair) =>
  `<button class="bn" data-a="${action}"${id ? ` data-id="${id}"` : ""}${styleAttr(colorVars(pair))}>` +
  `<small>${small}</small><b>${title}</b><span>${sub}</span></button>`;

/** Плитки подборок для витрины поиска: «Для этого часа» (если вошли) и подборки MIXES, где есть треки. */
function mixTiles() {
  const tiles = [];
  const hour = S.rec ? playable(S.rec.forHour) : [];
  if (loggedIn() && hour.length) {
    const mix = hourMix();
    tiles.push(mixTile("hourpg", "", t("Для этого часа"), mix.n, `${nTracks(hour.length)} ${t("для вас")}`, mix.c));
  }
  Object.entries(MIXES).forEach(([id, m]) => {
    const count = playable(m.ids()).length;
    if (count) tiles.push(mixTile("mix", id, t(m.sub), t(m.title), nTracks(count), m.c));
  });
  return tiles.slice(0, 4).join("");
}

/**
 * Витрина поиска — пока ничего не набрано: подборки, жанры и самое популярное в каталоге
 * (4 альбома, 4 исполнителя, 7 треков, 4 плейлиста). Популярность — по прослушиваниям их треков,
 * у исполнителей сначала — слушатели за месяц; треки — как «Популярное» на главной.
 */
function searchHome() {
  const plays = catalogPlays();
  const top = (list, score, n) => list.slice().sort((a, b) => (score(b) - score(a)) || (a.id - b.id)).slice(0, n);
  const albums = top(AL.filter(a => tracksOf("al", a.id).length), plays.al, SEARCH_HOME.al);
  const artists = AR.filter(a => !S.noAr.has(a.id))
    .sort((a, b) => (b.ml - a.ml) || (plays.ar(b) - plays.ar(a)) || (a.id - b.id)).slice(0, SEARCH_HOME.ar);
  const tracks = (S.rec && S.rec.popular.length ? playable(S.rec.popular) : popularTracks(SEARCH_HOME.tr)).slice(0, SEARCH_HOME.tr);
  const lists = top(PL.filter(p => !p.h && !p.priv && p.tr.length), plays.pl, SEARCH_HOME.pl);
  const mixes = mixTiles(), gens = recGenres();
  const section = (show, title, html) => show ? `<h2>${title}</h2>${html()}` : "";
  const html =
    section(mixes, t("Подборки"), () => `<div class="mixes">${mixes}</div>`) +
    section(gens.length, t("Жанры"), () => foldGrid("s-gen", genreMosaic(gens, "search"), "gmos gsoft", 2, 4)) +
    section(albums.length, t("Популярные альбомы"), () => `<div class="grid g4">${albums.map(albumCard).join("")}</div>`) +
    section(artists.length, t("Популярные исполнители"), () => `<div class="grid g4">${artists.map(artistCard).join("")}</div>`) +
    section(tracks.length, t("Популярные треки"), () => trackList(tracks)) +
    section(lists.length, t("Популярные плейлисты"), () => `<div class="grid g4">${lists.map(playlistCard).join("")}</div>`);
  return `<div class="shome">${html || emptyNote(t("Здесь пока ничего нет."))}</div>`;
}


/* ==========================================================================
   «Сейчас играет»: проигрыватель с пластинкой на главной
   ========================================================================== */

/* ===== Значок громкости =====
   Динамик и три дуги: с ростом громкости дуги по очереди прорисовываются от середины к краям —
   каждая на своём отрезке громкости, так что значок показывает уровень почти плавно.
   Без звука дуги гаснут и появляется крестик. */

/** Отрезки громкости, на которых дорисовывается каждая дуга. */
const VOL_WAVES = [[0, .3], [.3, .6], [.6, 1]];
const VOL_ARCS = ["M14.56 9.43A4 4 0 0 1 14.56 14.57", "M16.86 7.5A7 7 0 0 1 16.86 16.5", "M19.16 5.57A10 10 0 0 1 19.16 18.43"];

/** Какая доля дуги i видна при громкости v (0…1). */
const volumeArc = (v, i) => clamp((v - VOL_WAVES[i][0]) / (VOL_WAVES[i][1] - VOL_WAVES[i][0]), 0, 1);

/** Стиль дуги: видимый отрезок по центру (pathLength = 1), пустая — скрыта (иначе скруглённый конец даёт точку). */
const volumeArcStyle = part => ({ strokeDasharray: `${part} 2`, strokeDashoffset: String((part - 1) / 2), opacity: part > 0 ? "1" : "0" });

/** Разметка значка громкости для уровня v. */
function volumeIconHtml(v) {
  const css = o => `stroke-dasharray:${o.strokeDasharray};stroke-dashoffset:${o.strokeDashoffset};opacity:${o.opacity}`;
  return `<svg class="vi${v <= 0 ? " mute" : ""}" viewBox="0 0 24 24"><path d="M3 9v6h4l5 4V5L7 9z"/>` +
    VOL_ARCS.map((d, i) => `<path class="vw" pathLength="1" d="${d}" style="${css(volumeArcStyle(volumeArc(v, i)))}"/>`).join("") +
    `<path class="vx" d="M15.5 9.5l5 5m0-5-5 5"/></svg>`;
}

/** Перерисовывает готовый значок под новый уровень (дуги дорисовываются плавно, см. .vw в стилях). */
function paintVolumeIcon(svg, v) {
  svg.classList.toggle("mute", v <= 0);
  svg.querySelectorAll(".vw").forEach((path, i) => Object.assign(path.style, volumeArcStyle(volumeArc(v, i))));
}

const imgVarAttr = img => img ? styleAttr("--img:" + cssUrl(img)) : "";

/** Пластинка; обложка альбома — на её этикетке. */
const vinylHtml = img => `<div class="vinyl${img ? " lb" : ""}"${imgVarAttr(img)}><i class="vr"></i><i class="vs"></i></div>`;

const progressBar = (posId, fillId, durId, dur) =>
  `<div class="pr"><span id="${posId}">0:00</span><div class="pt"><i id="${fillId}"></i></div><span id="${durId}">${fmtTime(dur)}</span></div>`;

/**
 * Кнопки плеера. where: stage — под пластинкой; fs — во весь экран (без «На весь экран»; очередь
 * скрыта стилями в полноэкранном режиме браузера на компьютере, см. #fs.native);
 * queue — во вкладке очереди (без очереди и «На весь экран», громкость выезжает вверх).
 */
function playerControls(x, where = "stage") {
  return `<div class="sctl">` +
    `<button class="tg" data-a="shuf" aria-label="${t("Перемешать")}">${icon("shuf")}</button>` +
    `<button data-a="prev" aria-label="${t("Предыдущий")}">${icon("prev")}</button>` +
    `<button class="pp" data-a="toggle" aria-label="${t("Играть или пауза")}"><svg class="i1"><use href="#play"/></svg><svg class="i2"><use href="#pause"/></svg></button>` +
    `<button data-a="next" aria-label="${t("Следующий")}">${icon("next")}</button>` +
    `<button class="tg" data-a="rpt" aria-label="${t("Повтор")}">${icon("rep")}</button>` +
    `<button class="lk" data-like="${x.id}" aria-label="${t("В избранное")}">${icon("heart")}</button>` +
    `<button class="mn" data-menu="cur" aria-label="${t("Меню трека")}" title="${t("Ещё")}">${icon("dots")}</button>` +
    // справа налево: громкость крайняя, перед ней — на весь экран и очередь
    // (в плеере на весь экран очередь — главный путь к ней на телефоне, где нижняя панель маленькая)
    (where != "queue" ? `<button class="qb" data-a="queue" aria-label="${t("Очередь")}" title="${t("Очередь")}">${icon("queue")}</button>` : "") +
    (where == "stage" ? `<button data-a="fs" aria-label="${t("На весь экран")}" title="${t("На весь экран")}">${icon("expand")}</button>` : "") +
    `<label class="svol vbox${where == "queue" ? " vup" : ""}">${volumeIconHtml(S.vol)}` +
    `<span class="vsl"><input type="range" min="0" max="100" value="${Math.round(S.vol * 100)}" data-vol aria-label="${t("Громкость")}"></span></label>` +
    `</div>`;
}

/**
 * Кончик иглы — как у настоящего проигрывателя: трубка прямая (фон .arm), и только у самого конца
 * она чуть загибается к пластинке, а головка продолжает этот загиб. Рисунок в пикселях, без
 * растяжения: загиб одинаковый на пластинке любого размера. Кончик уходит от оси всего на пару
 * градусов, поэтому перемотка по углу иглы (armRatio) остаётся прежней.
 */
const ARM_TIP =
  `<svg class="tip" viewBox="0 0 30 60" aria-hidden="true">` +
  `<defs><linearGradient id="armh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="h0"/><stop offset="1" class="h1"/></linearGradient></defs>` +
  `<path class="bend" d="M15 0V4Q15 15 12.5 23"/>` +
  `<g transform="translate(12.5 23) rotate(17)"><rect class="head" x="-8.5" y="-3" width="17" height="29" rx="4"/></g></svg>`;

function renderNowPlaying() {
  const el = $("#np"), x = track(S.cur);
  if (!x) {
    el.innerHTML = "";
    return;
  }
  ensureQueue();
  const a = album(x.al);
  // Обложка альбома — слева от подписей, а под ней обычным текстом название альбома и год
  // (вся обложка с подписью ведёт на альбом); в строке под исполнителем — только жанр.
  // В узком окне и на телефоне обложка с подписью становится компактной плашкой над названием.
  el.innerHTML =
    `<div class="turn">${vinylHtml(a.img)}<i class="arm" role="slider" tabindex="0" aria-label="${t("Игла: потяните, чтобы перемотать, или щёлкните для паузы")}">${ARM_TIP}</i></div>` +
    `<div class="info"><div class="ihead">` +
    `<button class="alb2" data-a="open" data-t="al" data-id="${x.al}" aria-label="${t("Открыть альбом")}">` +
    `<i class="alb2-cv${a.img ? " im" : ""}" data-p="${coverPattern(x.al)}"${styleAttr(coverStyle(a.c, a.img))}></i>` +
    `<span><em class="an">${esc(a.n)}</em>${a.y ? `<em class="ay"> · ${a.y}</em>` : ""}</span></button>` +
    `<div class="itext"><div class="bt lnk" data-a="gotr" data-id="${x.id}" title="${esc(x.t)}"><span>${esc(x.t)}</span></div>` +
    `<div class="art">${artistLinks(x)}</div>` +
    `<div class="chips2">${x.g ? `<button class="tag" data-a="gen" data-id="${esc(x.g)}">${esc(x.g)}</button>` : ""}</div>` +
    `</div></div>` +
    progressBar("sp", "sf", "npd", x.d) + playerControls(x) +
    (S.armUsed ? "" : t('<p class="hint">Потяните иглу по пластинке, чтобы перемотать, или приподнимите её, чтобы поставить на паузу.</p>')) +
    `</div>`;
}


/* ==========================================================================
   Полноэкранный плеер
   ========================================================================== */

const fsMetaText = x => [x.g, album(x.al).n, album(x.al).y].filter(Boolean).join(" · ");

function renderFullscreen() {
  const x = track(S.cur), a = album(x.al);
  S.fk = S.cur;
  LAYERS.forEach(sel => document.body.append($(sel)));
  $("#fs").innerHTML =
    `<button class="fsclose" data-a="fsx" aria-label="${t("Свернуть")}" title="${t("Свернуть")}">` +
    `<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>` +
    `<div class="fsb2"><div class="fsc"><div class="fsrec">${vinylHtml(a.img)}</div>` +
    `<div class="fscv lnk${a.img ? " im" : ""}" data-a="goalcur" data-p="${coverPattern(x.al)}"${imgVarAttr(a.img)}></div></div>` +
    `<div class="fsi"><div class="bt lnk" id="fst" data-a="gocur"><span>${esc(x.t)}</span></div>` +
    `<div class="art2 lnk" id="fsa" data-a="goarcur">${artistLinks(x)}</div>` +
    `<div class="fsmeta" id="fsm">${esc(fsMetaText(x))}</div>` +
    (S.fsUsed ? "" : t('<div class="fshint">Наведите сюда, чтобы управлять</div>')) +
    `<div class="fsctl"><div class="fsin"><div class="fsmv">${progressBar("fsp", "fsf", "fsd", x.d)}${playerControls(x, "fs")}</div></div></div>` +
    `</div></div>`;
  fitFsTitle();
}

/**
 * Название трека на весь экран переносится по словам; если оно не влезает
 * в три строки или слово длиннее строки, шрифт уменьшается.
 */
function fitFsTitle() {
  const box = $("#fst");
  if (!box) return;
  const text = box.firstElementChild || box;
  box.style.fontSize = "";
  box.style.overflowWrap = "normal";
  let size = parseFloat(getComputedStyle(box).fontSize), tries = 0;
  const fits = () => text.scrollWidth <= box.clientWidth + 1 && text.offsetHeight <= size * 3.15;
  while (!fits() && size > 24 && tries++ < 40) {
    size *= .93;
    box.style.fontSize = size + "px";
  }
  box.style.overflowWrap = "";
}

let fsHideTimer = 0;

/** Показывает элементы управления и прячет их после 3 секунд без движения. */
function fsShowControls() {
  const fs = $("#fs");
  fs.classList.add("ui");
  clearTimeout(fsHideTimer);
  fsHideTimer = setTimeout(() => fs.classList.remove("ui"), 3000);
}

/** Смена трека в полноэкранном режиме без перерисовки: тексты сменяются плавно (классы cA/cB по очереди). */
function fsUpdate() {
  const x = track(S.cur);
  if (!x) return;
  const a = album(x.al);
  // html — готовая разметка (исполнители со ссылками), иначе текст
  const setText = (id, text, html = false) => {
    const el = $("#" + id);
    if (!el) return;
    const inner = el.firstElementChild;
    if (html) el.innerHTML = text;
    else (inner && inner.tagName == "SPAN" ? inner : el).textContent = text;
    const wasA = el.classList.contains("cA");
    el.classList.remove("cA", "cB");
    el.classList.add(wasA ? "cB" : "cA");
  };
  setText("fst", x.t);
  setText("fsa", artistLinks(x), true);
  setText("fsm", fsMetaText(x));

  // фон вокруг обложки берёт цвет из переменных страницы и меняется вместе с ней
  const cover = $("#fs .fscv");
  setCover(cover, a.img);
  if (cover) cover.dataset.p = coverPattern(x.al);
  setCover($("#fs .fsrec .vinyl"), a.img, "lb");
  fitFsTitle();

  const dur = $("#fsd");
  if (dur) dur.textContent = fmtTime(x.d);
  const like = $("#fs .fsctl [data-like]");
  if (like) like.dataset.like = x.id;
  const fill = $("#fsf");
  if (fill) fill.style.width = "0%";
}


/* ==========================================================================
   Отрисовка страницы, шапка, навигация, меню
   ========================================================================== */

function render() {
  const [view, param] = S.v, main = $("#mn");
  if (!S.ready) {
    main.innerHTML = S.err ? V.err() : t('<div class="v skel">Загрузка…</div>');
    main.classList.add("flat");
    $("#np").hidden = true;
    renderHeader();
    renderSidebar();
    ui();
    return;
  }

  refreshArtistPics();   // каталог мог измениться (новый релиз, фит) — пересчёт по памяти, без запросов

  // Тот же экран с теми же вкладками (лайк, правка, ответ сервера) — перерисовка «тихая»:
  // без повторного каскадного появления, фокус остаётся в поле ввода
  // экран, где только что была заглушка «Загрузка…», получил данные — появление с анимацией
  const sig = renderSig(), quiet = RENDER.sig === sig && !main.querySelector(".skel"), sameView = RENDER.view === viewKey(S.v);
  RENDER.sig = sig;
  RENDER.view = viewKey(S.v);
  const focus = quiet ? focusedField(main) : null;
  // переключили вкладку на том же экране: подложки вкладок перетекают, шапка не появляется заново
  const tabsPrev = sameView ? tabsBefore() : null;
  const tabSwitch = sameView && !quiet;
  main.classList.toggle("tabsw", tabSwitch);
  // Тот же экран: страница не должна укорачиваться под текущей прокруткой. Иначе на короткой вкладке
  // (или пока она грузится) браузер подтягивал бы прокрутку вверх — и вся страница вместе с рядом
  // вкладок прыгала. Новый экран начинается сверху, ему запас не нужен.
  if (sameView) {
    const rest = document.documentElement.scrollHeight - main.offsetHeight;   // всё, кроме #mn
    main.style.minHeight = Math.max(0, Math.ceil(scrollY + innerHeight - rest)) + "px";
  } else main.style.minHeight = "";

  // ушли на другой экран — раскрытые блоки («Показать ещё», подробности) сворачиваются
  if (HIST.key !== null && viewKey(S.v) !== HIST.key) {
    S.ex = {};
    S.bx = {};
  }
  main.innerHTML = (V[view] || V.home)(param);
  // подписи блоков — по свежей разметке, до того как её дополнят поля, подложки и каскад
  RENDER.blocks = markKeptBlocks(main, tabSwitch ? RENDER.blocks : null);
  enhanceFields(main);
  if (view == "queue") syncQueueList();   // строки очереди дальше обновляются точечно
  watchQueueSide();
  saveView();
  histSync();
  main.classList.toggle("flat", view == "home");
  // из очереди на главную: нижняя панель сразу считается скрытой, а не появляется, чтобы тут же уехать
  if (view == "home" && document.body.classList.contains("on-queue")) document.body.classList.add("stage-on");
  document.body.classList.toggle("on-queue", view == "queue");   // во вкладке очереди свой плеер — нижняя панель не нужна
  $("#np").hidden = view != "home" || !track(S.cur);   // большая пластинка — только на главной
  renderHeader();
  renderSidebar();
  ui();
  stagger();
  foldInit();
  if (view == "home" || view == "artist") refreshStats();
  if (view == "artist") loadSimilar(param);
  if (view == "user") loadPerson(param);
  if (view == "lib") refreshHistory();
  if (view == "search" && !isTouch()) {   // на телефоне клавиатура выезжает только по нажатию на поле
    const input = $("#sq");
    if (input) input.focus({ preventScroll: true });
  }
  revealActiveTabs(tabsPrev);
  tabsAfter(tabsPrev);
  if (quiet) {
    skipEntrance(main);
    restoreFocus(main, focus);
  }
}

/* ===== Тихая перерисовка ===== */

/** Последняя отрисованная подпись экрана (см. renderSig), сам экран и подписи его блоков (markKeptBlocks). */
const RENDER = { sig: "", view: "", blocks: [] };

/** Подпись экрана: сам экран с параметром и выбранные на нём вкладки. */
const renderSig = () => viewKey(S.v) + "|" + [S.st, S.lpt, S.mt, S.ct, S.fbv, S.statDays].join(",");

/** Анимации появления, которые при тихой перерисовке сразу доигрываются до конца. */
const ENTRANCE = new Set(["vin", "rise", "xin", "qfromL", "qfromR"]);

/**
 * Новое содержимое root встаёт на место без анимации появления (браузеры без getAnimations просто анимируют).
 * all — доиграть вообще все конечные анимации (возврат по истории), а не только появление из ENTRANCE.
 */
function skipEntrance(root, all = false) {
  if (!root.getAnimations) return;
  root.getAnimations({ subtree: true }).forEach(an => {
    if (!(an instanceof CSSAnimation)) return;
    const finite = an.effect && an.effect.getTiming().iterations !== Infinity;
    if (all ? finite : ENTRANCE.has(an.animationName)) an.finish();
  });
}

/* ===== Смена вкладки: что осталось на месте =====
   При переключении вкладки (или подвкладки) экран перерисовывается целиком, но плавно появляется только
   то, что действительно сменилось. Блоки, которые остались прежними, — пояснение, строка подвкладок,
   поле поиска — получают класс keep и стоят на месте (см. #mn.tabsw в styles.css): иначе ряд подвкладок
   заново «проявлялся» под летящей подложкой. */

/** Крупные блоки экрана: дети .v, а у обёрток раскладки (.mlay, .mmain, .sbody) — их дети. */
function screenBlocks(root) {
  const out = [];
  const walk = box => [...box.children].forEach(el => el.matches(".mlay, .mmain, .sbody") ? walk(el) : out.push(el));
  const view = root.querySelector(":scope > .v");
  if (view) walk(view);
  return out;
}

/**
 * Подпись блока для сравнения: разметка без выбранной вкладки и без чисел. Строка вкладок с другой
 * выбранной вкладкой или с обновившимся счётчиком — тот же блок; изменившиеся числа просто меняются на месте.
 */
const blockSig = el => el.outerHTML
  .replace(/ class="on"/g, ' class=""')
  .replace(/ aria-selected="(true|false)"/g, "")
  .replace(/>[\d\s.,%]+</g, "><");

/**
 * Помечает классом keep блоки, которые были и в прошлой отрисовке (prev — их подписи; null — сравнивать
 * не с чем). Возвращает подписи блоков этой отрисовки.
 */
function markKeptBlocks(root, prev) {
  const blocks = screenBlocks(root), sigs = blocks.map(blockSig);
  if (prev) {
    const before = new Set(prev);
    blocks.forEach((el, i) => { if (before.has(sigs[i])) el.classList.add("keep"); });
  }
  return sigs;
}

/** Поле ввода в фокусе внутри root: как найти его после перерисовки и где стоял курсор. */
function focusedField(root) {
  const el = document.activeElement;
  if (!el || !root.contains(el) || !el.matches("input, textarea")) return null;
  const key = el.id ? "#" + el.id : el.dataset.ms ? `[data-ms="${el.dataset.ms}"]` : el.name ? `[name="${el.name}"]` : "";
  if (!key) return null;
  let start = null, end = null;
  try {
    start = el.selectionStart;
    end = el.selectionEnd;
  } catch { /* у части типов полей нет выделения */ }
  return { key, start, end };
}

/** Возвращает фокус и курсор в поле, сохранённое focusedField. */
function restoreFocus(root, saved) {
  if (!saved) return;
  const el = root.querySelector(saved.key);
  if (!el) return;
  el.focus({ preventScroll: true });
  try {
    if (saved.start != null) el.setSelectionRange(saved.start, saved.end);
  } catch { /* поле без выделения (number, date) */ }
}

/* ===== Подложка вкладок =====
   В рядах вкладок (.tabs, .seg, разделы каталога .mvert) выбранную вкладку отмечает общая подложка
   .tind — как в навигации шапки: при переключении она перетекает к новой вкладке, а не перескакивает.

   Чтобы полёт был ровным, даже когда браузер занят:
   • подложка двигается только через transform — такую анимацию браузер ведёт в отдельном потоке,
     и она не замирает, пока строится тяжёлая вкладка (статистика, длинные списки). Чтобы края-полукруги
     не растягивались при смене ширины, подложка собрана из трёх частей: левый край, середина, правый край;
   • при щелчке подложка вылетает сразу, на ещё старом ряду (tabPreflight), а перерисовка экрана идёт
     кадром позже — к этому моменту полёт уже идёт сам;
   • экран перерисовывается (и ещё раз — когда приходят данные вкладки), а полёт продолжается с того же
     места и с той же скоростью: TAB_FLIGHT хранит, откуда и куда подложка летит и когда вылетела;
   • цвет надписей меняется вместе с полётом: прежняя вкладка темнеет, когда подложка с неё уходит,
     новая светлеет, когда подложка подлетает, — а не обе разом в момент щелчка. */

const TAB_ROWS = "#mn .tabs, #mn .seg, #mn .mvert";
const TAB_MOVE = 500;           // длительность полёта, мс — как у подложки в шапке
const TAB_FLIGHT = new Map();   // ключ ряда → { from, to, start, fromIdx, toIdx }; start — по часам анимаций

/** Время по часам анимаций страницы (document.timeline): от него отсчитывается начало полёта. */
const animClock = () => document.timeline.currentTime ?? performance.now();

/** Ряды вкладок с ключами «вид ряда + номер на странице» — по ним ряд узнаётся после перерисовки. */
function tabRows() {
  const count = {};
  return $$(TAB_ROWS).map(row => {
    const kind = row.classList.contains("tabs") ? "tabs" : row.classList.contains("mvert") ? "mvert" : "seg";
    count[kind] = (count[kind] || 0) + 1;
    return [kind + count[kind], row];
  });
}

const tabButtons = row => [...row.querySelectorAll(":scope > button")];

/** Место вкладки в ряду (ряд — offsetParent; координаты — по содержимому ряда, с учётом его прокрутки). */
const tabBox = el => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight });
const sameBox = (a, b) => ["left", "top", "width", "height"].every(k => Math.abs(a[k] - b[k]) < .5);

/** Где подложка ряда видна прямо сейчас (в полёте — текущая точка полёта), в координатах ряда. */
function currentTabBox(row) {
  const ind = row.querySelector(":scope > .tind");
  if (!ind || ind.style.opacity == "0") return null;
  const [left, , right] = ind.children, r = row.getBoundingClientRect();
  const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
  const x = a.left - r.left - row.clientLeft + row.scrollLeft, y = a.top - r.top - row.clientTop + row.scrollTop;
  return { left: x, top: y, width: b.right - a.left, height: a.height };
}

/** transform трёх частей подложки (левый край, середина, правый край) для места g. */
function tabParts(g) {
  const r = Math.min(g.height, g.width) / 2, mid = Math.max(0, g.width - 2 * r);
  return [
    `translate(${g.left}px, ${g.top}px)`,
    `translate(${g.left + r - .5}px, ${g.top}px) scaleX(${mid + 1})`,   // на полпикселя заходит под края — без щелей
    `translate(${g.left + g.width - r}px, ${g.top}px)`
  ];
}

/** Новая подложка в ряду: три части; размер краёв — от высоты вкладок. */
function addTabIndicator(row) {
  const ind = document.createElement("i");
  ind.className = "tind";
  ind.setAttribute("aria-hidden", "true");
  ind.innerHTML = "<b></b><b></b><b></b>";
  row.prepend(ind);
  row.classList.add("hasind");
  return ind;
}

/** Ставит подложку на место g без анимации. */
function placeTab(ind, g) {
  ind.style.setProperty("--h", g.height + "px");
  ind.style.setProperty("--r", Math.min(g.height, g.width) / 2 + "px");
  const parts = tabParts(g);
  [...ind.children].forEach((part, i) => {
    part.getAnimations().forEach(an => an.cancel());
    part.style.transform = parts[i];
  });
}

/**
 * Полёт подложки (и цвета надписей) по записи f. Анимации привязаны к моменту вылета (startTime = f.start),
 * поэтому после перерисовки новая подложка сразу оказывается в той же точке полёта и летит дальше —
 * без паузы на «запуск» анимации, которая была бы, если бы мы просто перематывали её на прошедшее время. В конце подложка чуть проскакивает цель и возвращается, как в шапке, но не больше чем
 * на 6 px: при перелёте через весь ряд «пружина» шапки вынесла бы её за край ряда.
 */
function flyTab(row, ind, f) {
  const distance = Math.abs(f.to.left - f.from.left) + Math.abs(f.to.top - f.from.top) + Math.abs(f.to.width - f.from.width);
  const bounce = Math.min(.03, 6 / Math.max(1, distance));
  const timing = { duration: TAB_MOVE, easing: `cubic-bezier(.3, ${(1 + bounce * 10).toFixed(3)}, .4, 1)` };
  placeTab(ind, f.to);
  const from = tabParts(f.from), to = tabParts(f.to);
  [...ind.children].forEach((part, i) => {
    part.animate([{ transform: from[i] }, { transform: to[i] }], timing).startTime = f.start;
  });

  // надписи: новая вкладка светлеет к прилёту подложки, прежняя — тускнеет, как только та с неё ушла
  const buttons = tabButtons(row), now = buttons[f.toIdx], was = buttons[f.fromIdx];
  if (!now || !was || now === was) return;
  // у кнопок есть CSS-переход цвета (для наведения): после смены .on он сразу показал бы конечные цвета
  // на первый кадр — снимаем его, цвет здесь ведёт анимация ниже
  [now, was].forEach(b => {
    getComputedStyle(b).color;   // пересчёт стилей — переход заводится здесь, его и снимаем
    b.getAnimations().forEach(an => { if (an.transitionProperty == "color") an.cancel(); });
  });
  const onColor = getComputedStyle(now).color, offColor = getComputedStyle(was).color, linear = { duration: TAB_MOVE };
  now.animate([{ color: offColor }, { color: offColor, offset: .25 }, { color: onColor, offset: .6 }, { color: onColor }], linear).startTime = f.start;
  was.animate([{ color: onColor }, { color: offColor, offset: .35 }, { color: offColor }], linear).startTime = f.start;
}

/** Где подложки стоят сейчас, до перерисовки, какая вкладка выбрана и как прокручен ряд (узкий экран). */
function tabsBefore() {
  const out = {};
  tabRows().forEach(([key, row]) => {
    const box = currentTabBox(row), on = row.querySelector(":scope > button.on");
    if (box) out[key] = { box, idx: on ? tabButtons(row).indexOf(on) : -1, scroll: row.scrollLeft };
  });
  return out;
}

/** Подложки в новых рядах; prev — где они были до перерисовки (тот же экран): оттуда и летят. */
function tabsAfter(prev) {
  const now = animClock();
  tabRows().forEach(([key, row]) => {
    const ind = addTabIndicator(row), on = row.querySelector(":scope > button.on");
    if (!on) {
      ind.style.opacity = "0";
      TAB_FLIGHT.delete(key);
      return;
    }
    const to = tabBox(on), toIdx = tabButtons(row).indexOf(on), flight = TAB_FLIGHT.get(key), was = prev && prev[key];
    if (reduceMotion()) return placeTab(ind, to);
    if (flight && flight.toIdx == toIdx && now - flight.start < TAB_MOVE) {
      // та же цель, подложка ещё в пути — летит дальше (цель могла чуть сдвинуться: число на вкладке)
      flight.to = to;
      flyTab(row, ind, flight);
    } else if (was && !sameBox(was.box, to)) {
      const f = { from: was.box, to, start: now, fromIdx: was.idx, toIdx };
      TAB_FLIGHT.set(key, f);
      flyTab(row, ind, f);
    } else {
      TAB_FLIGHT.delete(key);
      placeTab(ind, to);
    }
  });
}

/**
 * Щелчок по вкладке: подложка вылетает сразу, на ещё старом ряду, и только потом (вызывающий
 * откладывает действие на кадр) строится новый экран. true — полёт начат.
 */
function tabPreflight(btn) {
  const row = btn.parentElement;
  if (!row || !row.matches(TAB_ROWS) || btn.tagName != "BUTTON" || btn.classList.contains("on") || reduceMotion()) return false;
  const entry = tabRows().find(([, r]) => r === row), ind = row.querySelector(":scope > .tind");
  const old = row.querySelector(":scope > button.on"), from = currentTabBox(row);
  if (!entry || !ind || !old || !from) return false;
  const buttons = tabButtons(row);
  old.classList.remove("on");
  btn.classList.add("on");
  const f = { from, to: tabBox(btn), start: animClock(), fromIdx: buttons.indexOf(old), toIdx: buttons.indexOf(btn) };
  TAB_FLIGHT.set(entry[0], f);
  flyTab(row, ind, f);
  return true;
}

// ширина окна поменялась — вкладки сдвинулись, подложки встают под них сразу, без полёта
addEventListener("resize", () => {
  TAB_FLIGHT.clear();
  $$(TAB_ROWS).forEach(row => {
    const ind = row.querySelector(":scope > .tind"), on = row.querySelector(":scope > button.on");
    if (ind && on) placeTab(ind, tabBox(on));
  });
}, { passive: true });

/**
 * Ряды вкладок на узком экране прокручиваются вбок — выбранная вкладка должна быть видна,
 * а не прятаться за краем (например, «Обратная связь» в панели модератора).
 */
function revealActiveTabs(prev) {
  const keys = new Map(tabRows().map(([key, row]) => [row, key]));
  $$("#mn .tabs, #mn .stabs").forEach(row => {
    const on = row.querySelector(".on");
    if (!on || row.scrollWidth <= row.clientWidth) return;
    const left = clamp(on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, 0, row.scrollWidth - row.clientWidth);
    const was = prev && prev[keys.get(row)];
    if (was && !reduceMotion()) {
      // тот же ряд после перерисовки (переключили вкладку): прокрутка продолжается с прежнего места
      // и плавно доезжает до выбранной вкладки, а не перескакивает вместе со всеми вкладками
      row.scrollLeft = was.scroll;
      if (Math.abs(left - was.scroll) > 1) row.scrollTo({ left, behavior: "smooth" });
    } else row.scrollLeft = left;
  });
}

const rerender = () => { if (S.ready) render(); };

/** Порядковый номер (--k) для каскадного появления элементов списков и сеток. */
function stagger() {
  $$("#mn .grid,#mn .bento,#mn .mixes,#mn ul").forEach(box => {
    [...box.children].forEach((el, i) => el.style.setProperty("--k", String(Math.min(i, 14))));
  });
}

function renderHeader() {
  const account = loggedIn()
    ? `<button class="av${S.avatar ? " im" : ""}" data-a="avm" aria-label="${t("Профиль")}">` +
      (S.avatar ? `<img src="${esc(absUrl(S.avatar))}" alt="">` : esc((S.name[0] || "A").toUpperCase())) + `</button>` +
      `<div class="drop" id="dr" hidden><div class="mbox"><button data-a="me">${t("Моя страница")}</button>` +
      `<button data-a="set">${t("Настройки")}</button><button data-a="keys">${t("Горячие клавиши")}</button>` +
      (S.role == "mod" ? t('<button data-a="gomod">Панель модератора</button>') : "") +
      `<button data-a="out">${t("Выйти")}</button></div></div>`
    : `<button class="ic thm" data-a="look" aria-label="${t("Тема и язык")}" title="${t("Тема и язык")}">${icon(isDark() ? "moon" : "sun")}</button>` +
      `<button class="btn g" data-a="login">${t("Войти")}</button><button class="btn p" data-a="reg">${t("Зарегистрироваться")}</button>`;
  $("#hd").innerHTML = `<div class="acc">${account}</div>`;
  $(".fbb").hidden = S.role == "mod";   // модераторы сами читают обратную связь — отправлять её им незачем
}

/** Пункт навигации, к которому относятся вложенные экраны. */
const NAV_PARENT = { genre: "search", artist: "search", album: "search", mix: "search", pl: "lib", hour: "home", user: "lib" };

function renderSidebar() {
  const sd = $("#sd"), current = NAV_PARENT[S.v[0]] || S.v[0], shape = S.role + "|" + LANG;
  // Пункты те же (роль и язык не менялись) — только переставляем выделение. Подложка остаётся той же
  // и плавно перенацеливается, даже если экран перерисовался ещё раз посреди её движения
  // (так было с «Модер.»: данные панели приходят через мгновение, и подложка обрывалась).
  if (sd.dataset.shape === shape && $("#sd .ind")) {
    sd.querySelectorAll(".n").forEach(b => b.classList.toggle("on", b.dataset.id == current));
    return moveIndicator();
  }
  sd.dataset.shape = shape;
  // пункты меняются — подложка новая и начинает путь с того места, где прежняя была прямо сейчас
  const ind = $("#sd .ind"), cs = ind && getComputedStyle(ind);
  const fromLeft = cs && cs.left, fromWidth = cs && cs.width;
  const item = (id, ico, title) =>
    `<button class="n${current == id ? " on" : ""}" data-a="nav" data-id="${id}" title="${title}">${icon(ico)}<span>${title}</span></button>`;
  $("#sd").innerHTML = `<i class="ind"></i><button class="logo" data-a="home" aria-label="Echo"><i class="disc"></i></button>` +
    item("home", "home", t("Главное")) + item("search", "srch", t("Поиск")) + item("lib", "lib", t("Медиатека")) +
    (S.role == "mod" ? item("mod", "shield", t("Модер.")) : "");
  moveIndicator(fromLeft, fromWidth);
}

/** Подложка под активным пунктом навигации; fromLeft/fromWidth — откуда она начинает движение. */
function moveIndicator(fromLeft, fromWidth) {
  const ind = $("#sd .ind"), active = $("#sd .n.on");
  if (!ind) return;
  if (fromLeft) {
    ind.style.left = fromLeft;
    ind.style.width = fromWidth;
    void ind.offsetWidth;
  }
  if (!active) {
    ind.style.opacity = "0";
    return;
  }
  ind.style.opacity = "1";
  ind.style.left = active.offsetLeft + "px";
  ind.style.width = active.offsetWidth + "px";
}

/**
 * Всплывающее меню у кнопки (rect — её прямоугольник).
 * Пункт — [текст, действие, id, отключён]; "-" — разделитель; любая другая строка — заголовок.
 */
function menuAt(rect, items) {
  const menu = host("#menu");
  S.mr = rect;
  // .mbox — сама панель: на компьютере прозрачна для вёрстки, на телефоне — нижний лист над затемнением
  menu.innerHTML = `<div class="mbox">` + items.map(it => it === "-" ? "<hr>"
    : typeof it == "string" ? `<div class="mh">${esc(it)}</div>`
    : `<button data-a="${it[1]}" data-id="${esc(it[2] ?? "")}" ${it[3] ? "disabled" : ""}>${esc(it[0])}</button>`).join("") + `</div>`;
  menu.style.left = menu.style.top = menu.style.maxHeight = "";
  menu.dataset.dir = "";
  if (isPhone()) {   // на телефоне меню — нижний лист, место ему задают стили
    menu.hidden = false;
    return;
  }

  // замер — пока меню скрыто (visibility не влияет на размеры), чтобы появление шло уже с нужного места;
  // высота — полная, без прокрутки (ограничение стилей — только по высоте окна)
  menu.style.left = menu.style.top = "0px";
  const w = menu.offsetWidth, h = menu.offsetHeight;
  // Открываем под кнопкой; если там тесно (кнопка в плеере, низкий экран) — над ней. Не помещается
  // целиком ни там, ни там — меню сдвигается в ту сторону, где места больше, ровно настолько, чтобы
  // уместиться в окне (заходя на кнопку). Прокрутка — только если меню выше самого окна.
  const below = innerHeight - rect.bottom - 14, above = rect.top - 14, room = innerHeight - 16;
  const down = h <= below || (h > above && below >= above);
  const height = Math.min(h, room);
  if (height < h - 1) menu.style.maxHeight = height + "px";   // -1: доли пикселя не повод для прокрутки
  const top = down ? Math.min(rect.bottom + 6, innerHeight - 8 - height) : Math.max(8, rect.top - height - 6);
  menu.style.left = Math.max(8, Math.min(rect.right - w, innerWidth - w - 8)) + "px";
  menu.style.top = top + "px";
  // Появление всюду одинаковое относительно кнопки: меню «садится» на неё с дальней стороны.
  // Над кнопкой (нижняя панель) — сверху вниз, под кнопкой (плеер на главной) — зеркально.
  // исходное (скрытое) состояние сразу с новым направлением — без перехода между направлениями
  menu.style.transition = "none";
  menu.dataset.dir = down ? "down" : "up";
  void menu.offsetWidth;
  menu.style.transition = "";
  menu.hidden = false;
}

/** Пункты «в очередь» для меню трека (id), альбома ("al" + id) или исполнителя ("ar" + id). */
const queueMenuItems = value => [
  [t("Играть следующим"), "qnext", value],
  [t("Добавить в очередь"), "qadd", value],
  [t("Добавить в конец очереди"), "qend", value]
];

function albumMenu(id) {
  return [[t("Информация об альбоме"), "alinfo", id], ...queueMenuItems("al" + id)];
}

function trackMenu(id) {
  const inMyPlaylists = myPlaylists().some(p => p.tr.includes(+id));
  return [
    [t("Добавить в плейлист"), "addto", id],
    ...(inMyPlaylists ? [[t("Убрать из плейлиста"), "rmto", id]] : []),
    [t("Информация о треке"), "info", id],
    ...queueMenuItems(id),
    [t("Радио по треку"), "radio", "tr" + id, !canPlay(track(id))],
    "-",
    [t("Перейти к альбому"), "gotr", id],
    [t("Перейти к исполнителю"), "goar", id],
    [loggedIn() ? t("Скачать трек") : t("Скачать (после входа)"), "dl", id, !loggedIn()],
    ...dislikeMenuItems("tr", id)
  ];
}

/** Меню «⋯» на странице исполнителя: очередь, «Не рекомендовать», у модератора — правка и объединение. */
function artistMenu(id) {
  return [
    ...queueMenuItems("ar" + id),
    ...dislikeMenuItems("ar", id),
    ...(S.role == "mod" ? ["-", [t("Изменить информацию"), "aredit", id], [t("Объединить с другим…"), "armerge", id]] : [])
  ];
}


/* ==========================================================================
   «Не рекомендовать»
   Треки и исполнители, которых человек убрал из своих подборок, автопродолжения и радио.
   Хранит их сервер (/dislikes, учитывает Recommender); здесь — наборы S.noTr и S.noAr для меню,
   фильтр «Рекомендуемых» и «Похожих исполнителей» и окно, где отметку можно снять.
   ========================================================================== */

const DISLIKE_URL = { tr: id => `/dislikes/tracks/${id}`, ar: id => `/dislikes/artists/${id}` };
const DISLIKE_SET = { tr: "noTr", ar: "noAr" };

/** Пункт меню «Не рекомендовать» / «Снова рекомендовать» — только для вошедших: отметки хранит аккаунт. */
const dislikeMenuItems = (kind, id) => !loggedIn() ? [] : ["-",
  [S[DISLIKE_SET[kind]].has(+id) ? t("Снова рекомендовать") : t("Не рекомендовать"), kind == "tr" ? "notr" : "noar", id]];

/** Трек скрыт из рекомендаций — сам или через исполнителя (основного или приглашённого). */
const isDisliked = x => S.noTr.has(x.id) || trackArtists(x).some(a => a.id && S.noAr.has(a.id));

/** «Скрыто: 2 трека · 1 исполнитель» — для настроек. */
const dislikeSummary = () => [S.noTr.size ? nTracks(S.noTr.size) : "", S.noAr.size ? nArtists(S.noAr.size) : ""].filter(Boolean).join(" · ");

/** Ставит или снимает отметку; подборки и продолжение очереди после этого подбираются заново. */
async function toggleDislike(kind, id) {
  if (requireLogin(t("Войдите, чтобы настраивать рекомендации"))) return;
  const key = DISLIKE_SET[kind], hide = !S[key].has(id);
  const r = await act(() => api(DISLIKE_URL[kind](id), { method: hide ? "PUT" : "DELETE" }));
  if (!r) return;
  // свежие отметки — первыми, как их отдаёт сервер
  S[key] = hide ? new Set([id, ...S[key]]) : new Set([...S[key]].filter(x => x != id));
  toast(r.message);
  if ($("#bd .dlw")) modal(dislikesModal());   // окно со списком скрытого открыто — обновляем его
  recommendationsChanged();
}

/** Отметки изменились: продолжение очереди, подборки и секции, где они видны, — заново. */
function recommendationsChanged() {
  resetContinuation();
  prefetchContinuation();
  refreshAutoView();
  const similar = $("#mn [data-sim]");
  if (similar) {
    similar.innerHTML = similarSection(+similar.dataset.sim);
    foldInit();
  }
  if (onView("home")) rerender();   // «Рекомендуемые исполнители» фильтруются сразу, не дожидаясь сервера
  loadRecs(true).then(changed => { if (changed && onView("home", "hour")) rerender(); });
}

/** Окно «Скрыто из рекомендаций»: всё, что человек просил не рекомендовать, с кнопкой «Вернуть». */
function dislikesModal() {
  const row = (cover, title, sub, value) =>
    `<li class="mr"><div class="mrl">${cover}<span class="mrt"><b>${esc(title)}</b><small>${sub}</small></span></div>` +
    `<div class="mra"><button class="btn g" data-a="undis" data-id="${value}">${t("Вернуть")}</button></div></li>`;
  const rows = [
    ...[...S.noAr].map(catalogArtist).filter(Boolean).map(a => row(miniCover(a.c, a.pic), a.n, t("Исполнитель"), "ar" + a.id)),
    ...[...S.noTr].map(id => track(id)).filter(Boolean).map(x => row(miniCover(trackPair(x.id), trackCover(x)), x.t, esc(artistLine(x)), "tr" + x.id))
  ];
  return `<h3>${t("Скрыто из рекомендаций")}</h3><div class="dlw">` +
    `<p class="hint" style="padding:0">${t("Эти треки и исполнители не попадают в ваши подборки, автопродолжение и радио. Найти и включить их можно как обычно.")}</p>` +
    (rows.length ? `<ul class="mlist dlist">${rows.join("")}</ul>` : emptyNote(t("Пока ничего не скрыто. Убрать трек или исполнителя из рекомендаций можно в меню «⋯»."))) +
    `</div><button class="btn g" data-a="set">${t("Назад")}</button>`;
}


/* ==========================================================================
   Модальные окна
   ========================================================================== */

/** Открывает окно или заменяет содержимое уже открытого. */
function modal(html, cls) {
  closePick();   // панель списка или календаря относилась к прежнему содержимому окна
  const backdrop = host("#bd"), opening = backdrop.hidden;
  backdrop.innerHTML = `<div class="m${cls ? " " + cls : ""}" role="dialog" aria-modal="true">${html}</div>`;
  if (opening) {
    // анимация появления — только при открытии, а не при смене содержимого
    backdrop.classList.add("opening");
    clearTimeout(backdrop._t);
    backdrop._t = setTimeout(() => backdrop.classList.remove("opening"), 800);
  }
  enhanceFields(backdrop);   // списки и даты — в стиле сайта
  backdrop.hidden = false;
  document.body.classList.add("modal-on");   // страница под окном не прокручивается
  // на телефоне не ставим фокус в поле: иначе сразу выезжает клавиатура и закрывает пол-окна
  const input = backdrop.querySelector("input:not([type=hidden]):not(.nat),textarea");
  if (input && !isTouch()) input.focus();
}

function closeModal() {
  closePick();
  $("#bd").hidden = true;
  document.body.classList.remove("modal-on");
  S.pendAdd = null;
}

/** Форма внутри окна: без собственных отступов и анимации .m. */
const MODAL_FORM = 'class="m" style="padding:0;animation:none"';

/** Поле с подписью. У пароля справа «глазок»: показывает и прячет введённые символы (A.pwt). */
const field = (label, name, type = "text", attrs = "") => {
  const input = `<input name="${name}" type="${type}" ${attrs}>`;
  if (type != "password") return `<label class="fld">${label}${input}</label>`;
  const hint = t("Показать пароль");
  return `<label class="fld">${label}<span class="pwf">${input}` +
    `<button type="button" class="pwt" data-a="pwt" aria-pressed="false" aria-label="${hint}" title="${hint}">${icon("eye")}</button></span></label>`;
};

const reasonField = (label, name) =>
  `<label class="fld">${label}<textarea name="${name}" required maxlength="500" rows="3"></textarea><small data-cnt>0 / 500</small></label>`;

/** Проверка картинки перед загрузкой: тип и размер (как на сервере). Пустая строка — всё в порядке. */
function imageFileError(file) {
  if (!file) return "";
  if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) return t("Выберите изображение: jpg, png, gif или webp");
  return file.size > 5 * 1024 * 1024 ? t("Картинка слишком большая (максимум 5 МБ)") : "";
}

/** Список «название — значение»; пустые значения пропускаются. */
const infoList = rows => `<dl class="tinfo">` +
  rows.filter(([, v]) => v != null && String(v).trim() !== "").map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("") + `</dl>`;

/* --- Вход, регистрация с кодом из письма, восстановление пароля --- */

/** Поле для шестизначного кода; одно поле, чтобы код можно было вставить целиком. */
const codeField = () =>
  `<label class="fld">${t(S.codeInConsole ? "Код из консоли сервера" : "Код из письма")}<input name="c" class="otp" required inputmode="numeric" autocomplete="one-time-code" ` +
  `maxlength="6" pattern="[0-9]{6}" placeholder="000000"></label>`;

/**
 * Подсказка над полем кода. При сбросе пароля — осторожно: сервер отвечает одинаково для любой
 * почты, чтобы через «Забыли пароль?» нельзя было проверить, есть ли аккаунт.
 */
const codeSentNote = () => {
  if (S.codeInConsole) {
    const note = S.auth == "reset"
      ? "Если аккаунт с этой почтой есть, код выведен в консоль сервера"
      : "Код выведен в консоль сервера";
    return `<p class="hint" style="padding:0">${t(note)}.</p>`;
  }
  const email = `<b>${esc(S.authMail)}</b>`;
  const sent = S.auth == "reset"
    ? t("Если аккаунт с почтой {email} есть, на неё отправлен шестизначный код.", { email })
    : `${t("Мы отправили шестизначный код на")} ${email}.`;
  return `<p class="hint" style="padding:0">${sent} ${t("Если письма нет, загляните в «Спам».")}</p>`;
};

/** Кнопка повторной отправки; текст и доступность ведёт таймер startResendTimer. */
const resendButton = purpose => `<button type="button" class="btn g" data-a="resend" data-id="${purpose}" data-rs disabled></button>`;

/**
 * Под формой ввода кода — во всех сценариях, где код приходит на почту (регистрация, восстановление
 * пароля): подсказка про VPN (с ним письма с кодом иногда задерживаются или не доходят) и кнопка
 * обращения к модераторам, если код так и не пришёл (шаг help).
 */
const codeTrouble = () => S.codeInConsole ? "" :
  `<div class="vpn">${icon("shield")}<p><b>${t("Включён VPN?")}</b> ${t("Письмо с кодом может задержаться или не дойти. Выключите VPN и отправьте код ещё раз.")}</p></div>` +
  `<button type="button" class="btn g cdhelp" data-a="codehelp">${icon("chat")}${t("Код не пришёл? Написать модератору")}</button>`;

const emailField = () => field("Email", "e", "email", `required value="${esc(S.authMail)}"`);

/**
 * Шаги, связанные с письмом: запрос кода, ввод кода (подтверждение почты, новый пароль) и обращение
 * «код не пришёл». У этих окон свой «почтовый» малиновый вместо цвета обложки (класс mailm в styles.css):
 * насыщенный и с уклоном в розовый — не сливается с красным «Проблемы» и лайков.
 */
const MAIL_STEPS = new Set(["forgot", "code", "reset", "help", "helpdone"]);

/** Открывает (или меняет) окно входа на шаге S.auth. */
const showAuth = () => modal(authModal(), MAIL_STEPS.has(S.auth) ? "mailm" : "");

function authModal() {
  switch (S.auth) {
    case "in":
      return `<h3>${t("Вход")}</h3><form ${MODAL_FORM} data-f="auth">` + emailField() + field(t("Пароль"), "p", "password", "required") +
        `<button class="btn p">${t("Войти")}</button>` +
        `<button type="button" class="btn g" data-a="forgot">${t("Забыли пароль?")}</button>` +
        `<button type="button" class="btn g" data-a="reg">${t("Нет аккаунта? Зарегистрироваться")}</button></form>`;

    case "code":
      return `<h3>${t("Подтвердите почту")}</h3>${codeSentNote()}<form ${MODAL_FORM} data-f="confirm">` + codeField() +
        `<button class="btn p">${t("Подтвердить")}</button>${resendButton("register")}` +
        `<button type="button" class="btn g" data-a="reg">${t("Изменить данные")}</button></form>${codeTrouble()}`;

    case "forgot":
      return `<h3>${t("Восстановление пароля")}</h3><p class="hint" style="padding:0">${t("Пришлём код на почту, указанную при регистрации.")}</p>` +
        `<form ${MODAL_FORM} data-f="forgot">` + emailField() +
        `<button class="btn p" data-wait="${t("Отправляем код…")}">${t("Получить код")}</button><button type="button" class="btn g" data-a="login">${t("Вспомнили пароль? Войти")}</button></form>`;

    case "reset":
      return `<h3>${t("Новый пароль")}</h3>${codeSentNote()}<form ${MODAL_FORM} data-f="reset">` + codeField() +
        field(t("Новый пароль"), "p", "password", 'required minlength=8 maxlength=128 autocomplete="new-password"') +
        `<button class="btn p">${t("Сменить пароль")}</button>${resendButton("reset")}` +
        `<button type="button" class="btn g" data-a="forgot">${t("Указать другую почту")}</button></form>${codeTrouble()}`;

    // код не пришёл: обращение к модераторам (FORMS.codehelp), затем подтверждение
    case "help":
      return `<h3>${t("Код не пришёл")}</h3><p class="hint" style="padding:0">` +
        `${t("Модераторы получат обращение с адресом {email}: проверят, нет ли в нём ошибки, и помогут с входом.", { email: `<b>${esc(S.authMail)}</b>` })}</p>` +
        `<form ${MODAL_FORM} data-f="codehelp"><label class="fld">${t("Что случилось (необязательно)")}` +
        `<textarea name="t" maxlength="1000" rows="3" placeholder="${t("Например: жду код уже полчаса, в «Спаме» тоже пусто")}"></textarea></label>` +
        `<button class="btn p" data-wait="${t("Отправляем…")}">${t("Отправить модераторам")}</button>` +
        `<button type="button" class="btn g" data-a="codeback">${t("Назад к вводу кода")}</button></form>`;

    case "helpdone":
      return `<div class="cdsent">${icon("chat")}</div><h3>${t("Сообщение отправлено")}</h3>` +
        `<p class="lead" style="margin:0;max-width:none">${t("Модераторы увидят обращение и разберутся. А пока проверьте «Спам» и адрес почты — и, если включён VPN, выключите его и запросите код ещё раз.")}</p>` +
        `<button class="btn p" data-a="codeback">${t("Назад к вводу кода")}</button>`;

    default: {
      const draft = S.regDraft || {};
      return `<h3>${t("Регистрация")}</h3><form ${MODAL_FORM} data-f="auth">` +
        field(t("Имя пользователя"), "n", "text", `required minlength=2 maxlength=30 value="${esc(draft.n || "")}"`) +
        field("Email", "e", "email", `required value="${esc(draft.e || "")}"`) +
        field(t("Пароль"), "p", "password", 'required minlength=8 maxlength=128 autocomplete="new-password"') +
        `<p class="hint" style="padding:0">${t("На почту придёт код — аккаунт создастся после его ввода.")} ` +
        `${t("Регистрируясь, вы принимаете {link}.", { link: `<a href="#" data-a="privacy">${t("политику конфиденциальности")}</a>` })}</p>` +
        `<button class="btn p" data-wait="${t("Отправляем код…")}">${t("Продолжить")}</button><button type="button" class="btn g" data-a="login">${t("Уже есть аккаунт? Войти")}</button></form>`;
    }
  }
}

/** Открывает ввод кода и показывает, где искать код при текущей настройке сервера. */
function showCodeStep(step, r) {
  S.auth = step;
  S.authMail = r.email || S.authMail;
  S.codeInConsole = r.codeInConsole === true;
  showAuth();
  startResendTimer(r.resendIn);
}

let resendTimer = 0;

/** Обратный отсчёт на кнопке «Отправить ещё раз»; останавливается, когда окно закрыли. */
function startResendTimer(seconds) {
  S.resendAt = Date.now() + (seconds || 0) * 1000;
  clearInterval(resendTimer);
  const tick = () => {
    const button = $("[data-rs]");
    if (!button) return clearInterval(resendTimer);
    const left = Math.ceil((S.resendAt - Date.now()) / 1000);
    button.disabled = left > 0;
    button.textContent = left > 0 ? `${t("Отправить ещё раз через")} ${fmtTime(left)}` : t("Отправить код ещё раз");
    if (left <= 0) clearInterval(resendTimer);
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

/* --- Обратная связь: окно «Идея / Проблема / Добавить музыку» (тексты в FEEDBACK — ключи для t()) --- */

const FEEDBACK = {
  idea: {
    title: "Идея", sub: "Как сделать Echo лучше", icon: "bulb",
    hint: "Расскажите, чего не хватает или что можно сделать удобнее.",
    // примеры в поле ввода — шуточные, каждый раз случайный (см. feedbackPlaceholder)
    placeholders: [
      "Например: кнопку, которая подбирает музыку под настроение моего кота…",
      "Например: режим «концерт на Луне» — с эхом и без гравитации…",
      "Например: чтобы пластинка крутилась быстрее, когда играет что-то бодрое…",
      "Например: плейлист, который сам угадывает, что я захочу послушать завтра…",
      "Например: кнопку «телепортировать меня на этот концерт»…"
    ],
    thanks: "Спасибо за идею!",
    thanksText: "Предложение уже у модераторов. Именно такие идеи делают Echo лучше."
  },
  bug: {
    title: "Проблема", sub: "Что-то работает не так", icon: "bug",
    hint: "Опишите, что произошло и что вы делали перед этим — так проблему найдут быстрее.",
    placeholders: [
      "Например: трек заиграл задом наперёд, и я услышал тайное послание…",
      "Например: пластинка улетела за край экрана и не вернулась…",
      "Например: нажал «лайк», а сердечко разбилось на тысячу маленьких сердечек…",
      "Например: громкость застряла на 11 из 10…",
      "Например: очередь начала сама себя перемешивать по ночам…"
    ],
    thanks: "Спасибо, что сообщили!",
    thanksText: "Модераторы получили ваше сообщение и постараются всё исправить как можно скорее."
  },
  // запрос на добавление в каталог исполнителя или альбома, которого на сайте пока нет
  request: {
    title: "Добавить музыку", sub: "Нет исполнителя или альбома", icon: "notep",
    hint: "Не нашли любимого исполнителя или альбом? Напишите, что добавить: имя исполнителя, название альбома, а если есть — ссылку на него.",
    placeholders: [
      "Например: исполнитель «Ночные трамваи», альбом «Последний рейс» — слушаю его с седьмого класса…",
      "Например: группу, под которую моя бабушка танцевала в молодости, — «Синие ёжики»…",
      "Например: альбом «Музыка для полёта на воздушном шаре» — без него никуда…",
      "Например: исполнителя, которого знаем только я и мой сосед, — пора это исправить…",
      "Например: «Кот в наушниках», альбом «Мурлыкающий бас», 2019 год…"
    ],
    thanks: "Спасибо за запрос!",
    thanksText: "Модераторы проверят, можно ли добавить эту музыку в каталог. Возможно, скоро она появится в Echo."
  }
};

/** Случайный шуточный пример для поля ввода. */
const feedbackPlaceholder = kind => {
  const list = FEEDBACK[kind].placeholders;
  return t(list[Math.floor(Math.random() * list.length)]);
};

/**
 * Окно отзыва. Вместо обычных вкладок — карточки типов: выбранная раскрывается, окрашивает
 * окно в свой цвет и показывает подпись, остальные сжимаются до значка.
 */
function feedbackModal() {
  const kind = S.fbKind, card = id =>
    `<button type="button" class="fbt" data-a="fbk" data-id="${id}" aria-pressed="${id == kind}">` +
    `<span class="fbi">${icon(FEEDBACK[id].icon)}</span><span class="fbtx"><b>${t(FEEDBACK[id].title)}</b><small>${t(FEEDBACK[id].sub)}</small></span></button>`;
  return `<div class="fbw" data-kind="${kind}"><h3>${t("Обратная связь")}</h3>` +
    `<div class="fbsw">${Object.keys(FEEDBACK).map(card).join("")}</div>` +
    `<p class="fbh">${t(FEEDBACK[kind].hint)}</p>` +
    `<form ${MODAL_FORM} data-f="fb"><label class="fld"><textarea name="t" rows="5" required minlength="10" maxlength="1000" ` +
    `placeholder="${feedbackPlaceholder(kind)}"></textarea><small data-cnt>0 / 1000</small></label>` +
    `<button class="btn p fbsend" data-wait="${t("Отправляем…")}">${t("Отправить")}</button><p class="fbcd" hidden></p></form></div>`;
}

/** Благодарность после отправки — с анимированным значком в цвете выбранного типа. */
const feedbackThanks = kind =>
  `<div class="fbw fbdone" data-kind="${kind}"><div class="fbburst"><span class="fbi">${icon(FEEDBACK[kind].icon)}</span></div>` +
  `<h3>${t(FEEDBACK[kind].thanks)}</h3><p class="lead" style="margin:0;max-width:none">${t(FEEDBACK[kind].thanksText)}</p>` +
  `<button class="btn p" data-a="closem">${t("Готово")}</button></div>`;

/*
 * Защита от спама на стороне сайта: после отправки кнопка «Отправить» недоступна
 * 2 минуты (время хранится в браузере). Главная проверка — на сервере: интервал,
 * лимит в сутки и запрет повторов.
 */
const FEEDBACK_COOLDOWN = 120;
let feedbackTimer = 0;

function startFeedbackCooldown() {
  clearInterval(feedbackTimer);
  let sentAt = 0;
  try { sentAt = +localStorage.getItem("echo.fbAt") || 0; } catch { }
  const tick = () => {
    const button = $("#bd .fbsend"), note = $("#bd .fbcd");
    if (!button) return clearInterval(feedbackTimer);
    const left = Math.ceil(FEEDBACK_COOLDOWN - (Date.now() - sentAt) / 1000);
    button.disabled = left > 0;
    note.hidden = left <= 0;
    note.textContent = left > 0 ? `${t("Следующее сообщение можно отправить через")} ${fmtTime(left)}` : "";
    if (left <= 0) clearInterval(feedbackTimer);
  };
  tick();
  feedbackTimer = setInterval(tick, 1000);
}

/** Отметка «Учтено» / «Вернуть в новые»: строка плавно уходит, сообщение переезжает в другой раздел. */
async function resolveFeedback(el, id, done) {
  if (el) el.disabled = true;
  const r = await act(() => api(`/mod/feedback/${id}/resolve`, { method: "POST", body: { done } }));
  if (!r) return void (el && (el.disabled = false));
  closeModal();
  const from = done ? "open" : "done", to = done ? "done" : "open";
  const item = (S.fb[from] || []).find(f => f.feedbackID == id);
  S.fb[from] = (S.fb[from] || []).filter(f => f.feedbackID != id);
  if (item && S.fb[to]) {
    item.resolvedAt = done ? new Date().toISOString().slice(0, 19).replace("T", " ") : null;
    item.resolvedByName = done ? S.name : null;
    S.fb[to] = [...S.fb[to], item].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  S.fb.openCount += done ? -1 : 1;
  S.fb.doneCount += done ? 1 : -1;
  const row = $(`[data-fb="${id}"]`);
  if (row) row.classList.add("out");
  setTimeout(() => { if (onView("mod") && S.mt == "fb") render(); }, row ? 260 : 0);
  toast(done ? t("Сообщение перенесено в «Учтённые»") : t("Сообщение возвращено в «Новые»"));
}

/** «Информация об альбоме» для слушателя (из каталога, без запроса к серверу). */
function albumAboutModal(a) {
  const tracks = T.filter(x => x.al == a.id);
  const unique = list => [...new Set(list.filter(Boolean))].join(", ");
  return `<h3>${t("Информация об альбоме")}</h3>` + infoList([
    [t("Название"), a.n],
    [t("Исполнитель"), artist(a.ar).n],
    [t("Дата выхода"), a.d ? new Date(a.d).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) : ""],
    [t("Треков"), tracks.length],
    [t("Длительность"), tracks.length ? fmtLong(tracks.reduce((sum, x) => sum + (x.d || 0), 0)) : ""],
    [t("Жанр"), unique(tracks.map(x => x.g))],
    [t("Лейбл"), unique(tracks.map(x => x.lb))],
    [t("Прослушиваний"), tracks.reduce((sum, x) => sum + x.pc, 0).toLocaleString(locale())],
    [t("В медиатеке"), S.alLiked.has(a.id) ? t("Да") : t("Нет")]
  ]) + `<button class="btn g" data-a="closem">${t("Закрыть")}</button>`;
}

/** Создание (p не передан) или правка плейлиста. */
function playlistModal(p) {
  const access = p && p.h
    ? `<p class="hint" style="padding:0">${t("Плейлист скрыт модератором, доступ изменить нельзя.")}</p><input type="hidden" name="pv" value="Public">`
    : `<label class="fld">${t("Доступ")}<select name="pv">` +
      `<option value="Public"${p && p.priv ? "" : " selected"}>${t("Публичный: виден всем")}</option>` +
      `<option value="Private"${p && p.priv ? " selected" : ""}>${t("Приватный: только вам")}</option></select></label>`;
  return `<h3>${p ? t("Редактировать плейлист") : t("Новый плейлист")}</h3>` +
    `<form ${MODAL_FORM} data-f="${p ? "editpl" : "newpl"}" data-id="${p ? p.id : ""}">` +
    field(t("Название"), "n", "text", `required maxlength=40 value="${p ? esc(p.n) : ""}"`) +
    field(t("Описание"), "d", "text", `maxlength=300 placeholder="${t("Необязательно")}" value="${p ? esc(p.ds) : ""}"`) +
    // Своя обложка — файл с устройства: доступа к облаку у пользователя нет, картинку хранит сервер.
    // «Убрать» срабатывает при сохранении (скрытое поле rc), до этого его можно передумать
    `<div class="fld">${t("Своя обложка")}<div class="fldr"><input name="cv" type="file" accept="image/jpeg,image/png,image/gif,image/webp">` +
    (p && p.img ? `<button type="button" class="rmv" data-a="rmcv" title="${t("Убрать обложку")}">${icon("trash")}<span>${t("Убрать")}</span></button>` : "") +
    `</div><input type="hidden" name="rc" value=""><small data-cvh>${t("Без своей обложки берётся обложка верхнего трека")}</small></div>` +
    access + `<button class="btn p">${p ? t("Сохранить") : t("Создать")}</button></form>`;
}

/** Информация о треке из базы (r — ответ /tracks/{id}/info). */
function trackInfoModal(r, myPlaylistNames) {
  const year = r.albumReleaseDate && yearOf(r.albumReleaseDate);
  return `<h3>${t("Информация о треке")}</h3>` + infoList([
    [t("Название"), r.title],
    [t("Исполнитель"), r.artistName],
    [t("При участии"), (r.feats || []).map(f => f.name).join(", ")],
    [t("Альбом"), r.album ? r.album + (year ? " · " + year : "") : ""],
    [t("Жанр"), r.genre],
    [t("Длительность"), r.duration ? fmtTime(r.duration) : ""],
    [t("Прослушиваний"), r.playCount != null ? String(r.playCount) : ""],
    [t("Автор"), r.author],
    [t("Лейбл"), r.label],
    [t("Источник фонограммы"), r.phonogramSource],
    [t("Добавлен в каталог"), String(r.createdAt || "").slice(0, 10)],
    [t("В избранном у"), r.favoritesCount + " " + plural(r.favoritesCount, t("пользователь"), t("пользователя"), t("пользователей"))],
    [t("В плейлистах"), String(r.playlistsCount)],
    [t("В ваших плейлистах"), myPlaylistNames.join(", ")]
  ]) + `<button class="btn g" data-a="closem">${t("Закрыть")}</button>`;
}

/* --- Оформление: тема и язык ---
 * Оба переключателя срабатывают сразу, без кнопки «Сохранить». Они есть в настройках
 * профиля, а гостю — в окне «Тема и язык» (кнопка с солнцем/луной в шапке).
 * Внешне это обычные «пилюли» сайта (как .seg), а характер — в мелочах: в теме
 * значок на ползунке перекатывается и превращается из солнца в луну, а языки —
 * это мини-плейлист из двух «треков»: какой играет, на том языке и сайт.
 */

/** Положения ползунка слева направо: тема и подпись (ключ для t()). */
const THEMES = [["light", "Светлая"], ["auto", "Как в системе"], ["dark", "Тёмная"]];

/**
 * Переключатель темы: ползунок в цвете акцента едет к выбранному пункту и везёт
 * с собой значок — солнце с лучами, наполовину закрашенный круг («как в системе»)
 * или месяц со звёздами. Значок перекатывается и плавно меняет форму.
 */
function skySwitch() {
  const pref = themePref();
  const stops = THEMES.map(([id, title]) =>
    `<button type="button" data-a="theme" data-id="${id}" aria-pressed="${pref == id}">${t(title)}</button>`).join("");
  return `<div class="sky" data-pos="${pref}" role="group" aria-label="${t("Тема оформления")}">` +
    `<i class="sky-pill" aria-hidden="true"><i class="sky-orb"></i><i class="sky-stars"></i></i>${stops}</div>`;
}

/** Название языка — всегда на самом этом языке. */
const LANG_NAMES = { ru: "Русский", uk: "Українська" };

/** Сколько «загружается» выбранный язык (полоска прогресса в .lp-bar), мс. */
const LANG_SWITCH_MS = 650;

/**
 * Переключатель языка — мини-плейлист из двух «треков», как строки треков на сайте.
 * У играющего вместо номера прыгает эквалайзер, у другого при наведении — «плей».
 * Нажатие «включает» язык: под строкой пробегает полоска прогресса, и сайт
 * переключается на этот язык.
 */
function langPlaylist() {
  const eq = `<i class="lp-eq"><i></i><i></i><i></i></i>`;
  const row = (id, number) => {
    const on = id == LANG;
    return `<button type="button" class="lp-row${on ? " on" : ""}" data-a="lang" data-id="${id}" aria-pressed="${on}">` +
      `<span class="lp-ico" aria-hidden="true"><span class="lp-n">${number}</span>${icon("play")}${eq}</span>` +
      `<span class="lp-txt"><b>${LANG_NAMES[id]}</b><small>${on ? t("Сейчас играет") : t("Включить")}</small></span>` +
      `<i class="lp-bar" aria-hidden="true"></i></button>`;
  };
  return `<div class="lp" role="group" aria-label="${t("Язык интерфейса")}">${LANGS.map((id, i) => row(id, pad2(i + 1))).join("")}</div>`;
}

/** Блок «Оформление»: тема и язык с подписями. */
const lookBlock = () =>
  `<div class="look"><div class="fld">${t("Тема оформления")}${skySwitch()}</div>` +
  `<div class="fld">${t("Язык интерфейса")}${langPlaylist()}</div></div>`;

/**
 * Смена языка на лету: подписи статичной разметки, страница, плеер и открытое окно
 * с переключателем перерисовываются на новом языке; введённое в форму сохраняется.
 */
function setLang(lang, keyboard = false) {
  LANG = lang;
  try { localStorage.setItem("echo.lang", lang); } catch { }
  localizeStatic();
  $("#menu").hidden = true;
  S.np = "";   // блок «Сейчас играет» перерисуется с новыми подписями
  render();
  if (fsOn() && track(S.cur)) renderFullscreen();
  refreshLookModal(keyboard);
}

/** Перерисовывает открытое окно настроек или «Тема и язык», не теряя введённого. */
function refreshLookModal(keyboard = false) {
  const box = $("#bd .m");
  if (!box || $("#bd").hidden || !box.querySelector(".look")) return;
  const form = box.querySelector("form[data-f=set]");
  const values = form ? [...form.elements].filter(el => el.name && el.type != "file").map(el => [el.name, el.value]) : [];
  modal(form ? settingsModal() : lookModal());
  const fresh = $("#bd form[data-f=set]");
  values.forEach(([name, value]) => { if (fresh && fresh.elements[name]) fresh.elements[name].value = value; });
  if (fresh && fresh.elements.p && fresh.elements.p.value) {
    const reveal = fresh.querySelector(".rv");   // поле «Текущий пароль» уже было открыто
    reveal.classList.add("on");
    reveal.inert = false;
  }
  // фокус — на переключатель, если переключали с клавиатуры, иначе никуда
  // (modal() ставит его в первое поле формы)
  const playing = $("#bd .lp-row.on");
  if (keyboard && playing) playing.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/** Окно «Тема и язык» для гостя. */
const lookModal = () =>
  `<h3>${t("Тема и язык")}</h3>${lookBlock()}${privacyLink()}<button class="btn g" data-a="closem">${t("Закрыть")}</button>`;

/** Ссылка на политику конфиденциальности под формами (регистрация, настройки, «Тема и язык»). */
const privacyLink = () =>
  `<p class="hint pvl" style="padding:0"><a href="#" data-a="privacy">${t("Политика конфиденциальности")}</a></p>`;

/*
 * Политика конфиденциальности: что сайт хранит, зачем, кому это видно и как удалить аккаунт.
 * Каждое утверждение здесь должно совпадать с тем, что делает код: меняется хранение данных —
 * меняется и этот текст (и его перевод в lang-uk.js). Абзацы — ключи для t().
 */
const PRIVACY = [
  ["Какие данные хранятся", [
    "Имя пользователя и адрес почты, которые вы указали при регистрации.",
    "Пароль — только в виде хеша: сам пароль не хранится и не может быть прочитан даже модератором.",
    "Аватар и свои обложки плейлистов, если вы их загрузили: эти картинки хранятся на сервере сайта.",
    "Ваши плейлисты, лайки и избранное, а также треки и исполнители, отмеченные «Не рекомендовать».",
    "История прослушиваний и пропусков треков вместе с IP-адресом — для счётчиков прослушиваний, защиты от накрутки и рекомендаций. По ней же строится раздел «История» в медиатеке, общий для всех ваших устройств: «Очистить историю» очищает этот раздел, но не статистику.",
    "Сообщения, отправленные через «Обратную связь».",
    "Если код подтверждения не пришёл и вы написали модераторам, — адрес почты, на который ждали код, и ваше пояснение.",
    "Если вы не вошли в аккаунт, браузер хранит случайный идентификатор гостя: по нему считаются прослушивания и строятся подборки. При входе история гостя переходит в аккаунт."
  ]],
  ["Кому это видно", [
    "Всем — имя, аватар, дата регистрации и публичные плейлисты (это ваша страница на сайте). Приватные плейлисты и отметки «Не рекомендовать» видите только вы.",
    "Модераторам — ещё и адрес почты, а также сообщения обратной связи и обращения «код не пришёл»."
  ]],
  ["Передача другим сервисам", [
    "Данные не продаются и не передаются третьим лицам. Письма с кодами подтверждения отправляются через почту Gmail, музыка, обложки альбомов и фото исполнителей хранятся в Cloudinary, шрифты загружаются с Google Fonts — эти сервисы, как и любой сайт, к которому обращается браузер, видят ваш IP-адрес."
  ]],
  ["Хранение в браузере", [
    "В localStorage браузера хранятся ключ входа в аккаунт и настройки: тема, язык, громкость, очередь, автопродолжение, а пока вы не вошли — ещё и история прослушиваний этого браузера (при входе и выходе она стирается). Рекламных и сторонних cookie на сайте нет."
  ]],
  ["Сколько хранятся данные", [
    "Прослушивания и пропуски — год, коды подтверждения почты — не дольше суток после истечения, обращения «код не пришёл» — 30 дней, всё остальное — пока существует аккаунт."
  ]],
  ["Как удалить аккаунт", [
    "В «Настройках» нажмите «Удалить аккаунт» и введите пароль. Аккаунт сразу удаляется вместе с плейлистами, лайками, отметками «Не рекомендовать», историей прослушиваний, сообщениями обратной связи и обращениями «код не пришёл» с этой почты; восстановить его нельзя."
  ]],
  ["Безопасность", [
    "Пароли хранятся хешем, попытки входа ограничены, после выхода и смены пароля прежние сессии перестают действовать, а «Выйти на других устройствах» в «Настройках» завершает все сессии, кроме текущей. Echo — учебный проект, поэтому не используйте здесь пароль, который стоит на других сайтах."
  ]]
];

/** Окно политики. back — открыто поверх другого окна: вместо «Закрыть» кнопка «Назад» к нему. */
function privacyModal(back) {
  const sections = PRIVACY.map(([title, items]) =>
    `<h4 class="msec">${t(title)}</h4>` +
    (items.length > 1 ? `<ul class="pvlist">${items.map(s => `<li>${t(s)}</li>`).join("")}</ul>` : `<p>${t(items[0])}</p>`)).join("");
  return `<h3>${t("Политика конфиденциальности")}</h3>` +
    `<div class="pvtext"><p class="hint" style="padding:0">${t("Echo — учебный музыкальный сервис (курсовой проект). Здесь описано, какие данные он хранит и зачем.")}</p>` +
    sections + `</div>` +
    `<button class="btn g" data-a="${back ? "privback" : "closem"}">${back ? t("Назад") : t("Закрыть")}</button>`;
}

/**
 * Настройки: сверху профиль, под ним оформление (применяется сразу), в самом низу —
 * «Сохранить» для профиля. Переключатели оформления — type="button", форму не отправляют.
 */
function settingsModal() {
  return `<h3>${t("Настройки")}</h3><form ${MODAL_FORM} data-f="set">` +
    field(t("Имя пользователя"), "n", "text", `value="${esc(S.name)}" minlength=2 maxlength=30`) +
    // текущий пароль нужен только для смены — поле плавно раскрывается, когда начали вводить новый
    `<div>${field(t("Новый пароль"), "p", "password", `minlength=8 maxlength=128 autocomplete="new-password" placeholder="${t("Оставьте пустым, чтобы не менять")}"`)}` +
    `<div class="rv" inert><div>${field(t("Текущий пароль"), "cp", "password", `autocomplete="current-password" placeholder="${t("Для подтверждения смены пароля")}"`)}` +
    `<p class="vpn">${t("Если включён VPN, письмо с кодом подтверждения может не дойти до почты.")} ` +
    `${t("Не приходит код — отключите VPN и попробуйте ещё раз.")}</p></div></div></div>` +
    // div, а не label: кнопка внутри label перехватывала бы щелчки по подписи
    `<div class="fld">${t("Аватар")}<div class="fldr"><input name="a" type="file" accept="image/jpeg,image/png,image/gif,image/webp">` +
    (S.avatar ? `<button type="button" class="rmv" data-a="rmav" title="${t("Убрать аватар")}">${icon("trash")}<span>${t("Убрать")}</span></button>` : "") +
    `</div></div>` +
    `<h4 class="msec">${t("Оформление")}</h4>${lookBlock()}${accountBlock()}` +
    `<button class="btn p msave">${t("Сохранить")}</button>${privacyLink()}</form>`;
}

/**
 * Раздел «Аккаунт» в настройках: скрытое из рекомендаций, выход на других устройствах и удаление.
 * Кнопки type="button" — форму профиля не отправляют, каждая открывает своё окно.
 */
function accountBlock() {
  const item = (action, title, sub, cls = "") =>
    `<button type="button" class="act${cls}" data-a="${action}"><span><b>${title}</b><small>${sub}</small></span></button>`;
  return `<h4 class="msec">${t("Аккаунт")}</h4><div class="acts">` +
    item("dislikes", t("Скрыто из рекомендаций"), dislikeSummary() || t("Ничего не скрыто")) +
    item("logoutall", t("Выйти на других устройствах"), t("Вход останется только на этом устройстве")) +
    item("delme", t("Удалить аккаунт"), t("Плейлисты, лайки и история удалятся навсегда"), " bad") +
    `</div>`;
}

/** Объединение исполнителей: всё, что у этого исполнителя, переходит к выбранному, а этот удаляется. */
const mergeModal = a => `<h3>${t("Объединить исполнителя")}</h3><form ${MODAL_FORM} data-f="merge" data-id="${a.id}">` +
  `<p class="lead" style="margin:0;max-width:none">${t("Для случая, когда один и тот же исполнитель оказался в каталоге дважды. Альбомы, треки, участие в чужих треках, прослушивания и лайки {name} перейдут к выбранному исполнителю, а {name} будет удалён.", { name: `<b>${esc(a.n)}</b>` })}</p>` +
  combo("into", t("С кем объединить"), "ar", 0, 0, a.id) +
  field(t("Пароль модератора"), "pw", "password", 'required autocomplete="current-password"') +
  `<button class="btn d">${t("Объединить")}</button><button type="button" class="btn g" data-a="closem">${t("Отмена")}</button></form>`;

const banModal = u => `<h3>${t("Блокировка:")} ${esc(u.username)}</h3><form ${MODAL_FORM} data-f="block" data-id="${u.userId}">` +
  reasonField(t("Причина (её увидит пользователь)"), "r") +
  `<label class="fld">${t("Срок")}<select name="s"><option value="1">${t("1 день")}</option><option value="7">${t("7 дней")}</option><option value="14">${t("14 дней")}</option>` +
  `<option value="30">${t("30 дней")}</option><option value="0">${t("До разблокировки")}</option><option value="c">${t("Своё время…")}</option></select></label>` +
  `<label class="fld cu" hidden>${t("Заблокировать до (ваше время)")}<input name="until" type="datetime-local" min="${localInputNow()}"></label>` +
  `<button class="btn d">${t("Заблокировать")}</button></form>`;

const hideModal = p => `<h3>${t("Скрыть плейлист «")}${esc(p.n)}»</h3><form ${MODAL_FORM} data-f="hide" data-id="${p.id}">` +
  reasonField(t("Причина (её увидит владелец)"), "r") + `<button class="btn d">${t("Скрыть")}</button></form>`;

const rejectModal = p => `<h3>${t("Отклонить заявку: «")}${esc(p.n)}»</h3><form ${MODAL_FORM} data-f="rjct" data-id="${p.id}">` +
  `<p class="hint" style="padding:0">${t("Заявка владельца:")} ${esc(p.req)}</p>` +
  reasonField(t("Что ещё нужно исправить (увидит владелец)"), "r") + `<button class="btn d">${t("Отклонить")}</button></form>`;

const appealModal = p => `<h3>${t("Заявка на разблокировку")}</h3><form ${MODAL_FORM} data-f="appeal" data-id="${p.id}">` +
  `<p class="hint" style="padding:0">${t("Причина скрытия:")} ${esc(p.hrs)}</p>` +
  reasonField(t("Что вы исправили"), "r") + `<button class="btn p">${t("Отправить заявку")}</button></form>`;

const totalPlays = tracks => tracks.reduce((sum, x) => sum + (x.pc || 0), 0);

/** Окно с подробностями исполнителя или альбома в панели модератора. */
const catalogInfoModal = (type, title, item, rows) =>
  `<h3>${title}</h3><div class="mhead">${miniCover(item.c, item.pic ?? item.img)}<b>${esc(item.n)}</b></div>${infoList(rows)}` +
  `<div class="mact"><button class="btn g" data-a="closem">${t("Закрыть")}</button>` +
  `<button class="btn p" data-a="medit" data-t="${type}" data-id="${item.id}">${t("Изменить информацию")}</button></div>`;

function artistInfoModal(a) {
  const ids = artistTracks(a.id), albums = AL.filter(x => x.ar == a.id);
  return catalogInfoModal("ar", t("Исполнитель"), a, [
    [t("Описание"), a.desc],
    [t("Ссылки"), a.links],
    [t("Слушателей в месяц"), fmtNum(a.ml)],
    [t("Альбомов"), albums.length],
    [t("Треков"), ids.length],   // свои и с его участием — как на странице исполнителя
    [t("Прослушиваний"), fmtNum(totalPlays(ids.map(track)))],
    [t("Аватар"), a.img]
  ]);
}

function albumInfoModal(a) {
  const tracks = T.filter(x => x.al == a.id), seconds = tracks.reduce((sum, x) => sum + (x.d || 0), 0);
  return catalogInfoModal("al", t("Альбом"), a, [
    [t("Исполнитель"), artist(a.ar).n],
    [t("Дата выхода"), a.d ? String(a.d).slice(0, 10) : ""],
    [t("Треков"), tracks.length],
    [t("Длительность"), seconds ? fmtTime(seconds) : ""],
    [t("Прослушиваний"), fmtNum(totalPlays(tracks))],
    [t("Цвет"), a.c.join(" → ")],
    [t("Обложка"), a.img]
  ]);
}

const editArtistModal = a => `<h3>${t("Изменить исполнителя")}</h3><form ${MODAL_FORM} data-f="editAr" data-id="${a.id}">` +
  `<label class="fld">${t("Имя")}<input name="n" required value="${esc(a.n)}"></label>` +
  `<label class="fld">${t("Описание")}<textarea name="d" rows="3">${esc(a.desc)}</textarea></label>` +
  `<label class="fld">${t("Ссылки")}<input name="l" value="${esc(a.links)}" placeholder="https://…"></label>` +
  `<label class="fld">${t("Ссылка на аватар в облаке")}<input name="u" type="url" value="${esc(a.img)}" placeholder="${t("Пусто — без аватара")}"></label>` +
  `<button class="btn p">${t("Сохранить")}</button></form>`;

const editAlbumModal = a => `<h3>${t("Изменить альбом")}</h3><form ${MODAL_FORM} data-f="editA" data-id="${a.id}">` +
  `<label class="fld">${t("Название")}<input name="t" required value="${esc(a.n)}"></label>${combo("ar", t("Исполнитель"), "ar", a.ar)}` +
  `<label class="fld">${t("Дата выхода")}<input name="dt" type="date" value="${esc(String(a.d || "").slice(0, 10))}"></label>` +
  `<label class="fld">${t("Ссылка на обложку в облаке")}<input name="u" type="url" value="${esc(a.img)}" placeholder="${t("Пусто — без обложки")}"></label>` +
  albumColorField(a) +
  `<button class="btn p">${t("Сохранить")}</button></form>`;

/**
 * Цвет альбома в форме правки. По умолчанию он подбирается по обложке; выбранный в палитре цвет
 * становится своим (скрытое поле cc) и важнее обложки, «Вернуть цвет обложки» его убирает.
 */
function albumColorField(a) {
  const auto = coverPair(a.img, a.raw, "al" + a.id + a.n)[0];
  return `<div class="fld">${t("Цвет альбома")}<div class="clr">` +
    `<input type="color" value="${a.cc || auto}" data-clr data-auto="${auto}" aria-label="${t("Цвет альбома")}">` +
    `<input type="hidden" name="cc" value="${a.cc}">` +
    `<span class="clrs">${a.cc ? t("Свой цвет") : t("По обложке")}</span>` +
    `<button type="button" class="btn g" data-a="clrauto"${a.cc ? "" : " hidden"}>${t("Вернуть цвет обложки")}</button>` +
    `</div><small>${t("Подбирается по обложке. Свой цвет важнее обложки и не меняется вместе с ней.")}</small></div>`;
}

/** Палитра или «Вернуть цвет обложки» поменяли цвет: скрытое поле, подпись и кнопка — в одном состоянии. */
function setAlbumColor(box, custom) {
  const picker = box.querySelector("[data-clr]");
  if (!custom) picker.value = picker.dataset.auto;
  box.querySelector("[name=cc]").value = custom ? picker.value : "";
  box.querySelector(".clrs").textContent = custom ? t("Свой цвет") : t("По обложке");
  box.querySelector("[data-a=clrauto]").hidden = !custom;
}

const editTrackModal = x => `<h3>${t("Изменить трек")}</h3><form ${MODAL_FORM} data-f="editT" data-id="${x.id}">` +
  `<label class="fld">${t("Название")}<input name="t" required value="${esc(x.t)}"></label>` +
  `<label class="fld">${t("Исполнитель (как показывается у трека)")}<input name="an" value="${esc(x.an)}"></label>` +
  combo("al", t("Альбом"), "al", x.al) +
  featField(trackArtists(x).slice(1).map(a => a.n).join(", ")) +
  freeCombo("g", t("Жанр"), "gen", x.g) +
  `<label class="fld">${t("Автор")}<input name="au" value="${esc(x.au)}"></label>` +
  `<label class="fld">${t("Лейбл")}<input name="lb" value="${esc(x.lb)}"></label>` +
  `<label class="fld">${t("Источник фонограммы")}<input name="ps" value="${esc(x.ps)}"></label>` +
  `<label class="fld">${t("Ссылка на аудио в облаке")}<input name="u" type="url" required value="${esc(x.url)}" placeholder="https://res.cloudinary.com/…"></label>` +
  `<button class="btn p">${t("Сохранить")}</button></form>`;

/** Удаление из панели модератора — только после ввода его пароля. after(ответ) — что сделать после удаления. */
function confirmDelete(title, text, path, after) {
  S.pd = { path, after };
  modal(`<h3>${esc(title)}</h3><p class="lead" style="margin:0;max-width:none">${text}</p><form ${MODAL_FORM} data-f="pwdel">` +
    field(t("Пароль модератора"), "pw", "password", 'required autocomplete="current-password"') +
    `<button class="btn d">${t("Удалить")}</button><button type="button" class="btn g" data-a="closem">${t("Отмена")}</button></form>`);
}

/** Сообщения модератора владельцу (скрытие плейлиста, отказ по заявке) — показываются один раз. */
async function checkNotices() {
  if (!S.token || S.role == "guest" || !$("#bd").hidden) return;
  let notices;
  try { notices = await api("/playlists/notices"); } catch { return; }
  if (!notices || !notices.length || !$("#bd").hidden) return;   // пока ждали ответ, могло открыться другое окно

  const items = notices.map(n => `<div class="nt"><b>«${esc(n.title)}»</b><p>` +
    (n.reply ? t("Заявка на разблокировку отклонена. ") + esc(n.reply) : t("Плейлист скрыт. Причина: ") + esc(n.reason)) + `</p></div>`).join("");
  modal(`<h3>${t("Сообщение от модератора")}</h3>${items}` +
    `<p class="hint" style="padding:0">${t("Откройте плейлист: в его меню «⋯» можно изменить данные и подать заявку на разблокировку.")}</p>` +
    `<button class="btn p" data-a="closem">${t("Понятно")}</button>`);
  api("/playlists/notices/ack", { method: "POST", body: { trackIds: notices.map(n => n.playlistID) } }).catch(() => { });
  await loadPlaylists();
  rerender();
}


/* ==========================================================================
   Персональное приветствие
   Окно со сценкой при открытии сайта для пользователей из секции Greetings
   (secrets.json, сервер — Services/Greetings.cs). Стили — раздел с тем же
   названием в styles.css.
   ========================================================================== */

/**
 * Показывает приветствие, если сервер прислал его текст, — при каждом открытии сайта и при входе.
 * Сообщения модератора проверяются после того, как окно закроют, — иначе они ждали бы
 * следующего возвращения на вкладку.
 */
function showGreeting() {
  const backdrop = $("#bd");
  if (!S.greeting || S.role == "guest" || !backdrop.hidden) return checkNotices();

  modal(greetMarkup(S.greeting), "greetm");
  const root = $("#bd .greet");
  fitGreeting(root);
  if (!reduceMotion()) playGreeting(root);   // без анимации сразу видна финальная сцена

  // Закрыть можно кнопкой, Esc или щелчком мимо окна — ловим само закрытие
  const watch = new MutationObserver(() => {
    if (!backdrop.hidden) return;
    watch.disconnect();
    checkNotices();
  });
  watch.observe(backdrop, { attributes: true, attributeFilter: ["hidden"] });
}

/*
 * Сценка приветствия — насмешка. Текст «A > B»: A выходит под прожектор, по имени пробегает блик,
 * вокруг мерцают искорки; между ними выскакивает ухмыляющийся «>»; B мучительно медленно, с опечаткой,
 * «печатает» своё имя, получает пузырь «Сервер занят, попробуйте позже» с вечным спиннером и сникает,
 * а A хихикает — и потом ещё, пока окно открыто. Текст без «>» — только выход A.
 *
 * Разметка (greetMarkup) сразу стоит в финальном положении: так сцену видят с «уменьшить движение».
 * Движение задаёт playGreeting через Web Animations API, частицы (искорки, «ха-ха») рисует greetFx.
 * Моменты сценки — в GREET_T; то, что после набора имени, — в GREET_AFTER: длительность набора
 * зависит от длины имени, поэтому эти моменты отсчитываются от его конца.
 */
const GREET_T = {
  light: 100,     // загорается прожектор над победителем
  enter: 150,     // победитель выходит под свет
  sparkle: 650,   // вокруг него начинают мерцать искорки
  vs: 650,        // выскакивает «>»
  caret: 880,     // у соперника мигает курсор…
  type: 1000,     // …и он медленно «печатает» имя
  btn: 1500       // кнопку не держим до конца сценки
};

const GREET_AFTER = {   // мс после того, как имя допечатано
  bubble: 150,    // пузырь «Сервер занят, попробуйте позже»
  poke: 260,      // «>» трижды тычет в соперника
  sag: 320,       // соперник сникает
  laugh: 400      // победитель хихикает
};

const GREET_LAUGH_EVERY = 4200;   // повторное хихиканье, пока окно открыто
const GREET_LAUGHS = ["ха", "ха-ха", "хи-хи", "пф", "ха!"];

const GREET_EASE = {
  settle: "cubic-bezier(.2, .8, .2, 1)",   // плавная остановка
  bounce: "cubic-bezier(.2, 1.5, .4, 1)"   // с перелётом
};

function greetMarkup(text) {
  const at = text.indexOf(">");
  const versus = at > 0 && at < text.length - 1;
  const winner = (versus ? text.slice(0, at) : text).trim();
  // data-t — копия имени для блика (.gl b::after)
  let stage = `<span class="gf gl"><b data-t="${esc(winner)}">${esc(winner)}</b></span>`;
  if (versus) {
    // Буквы соперника — по отдельности: по ним считается, докуда «допечатано» имя
    const letters = Array.from(text.slice(at + 1).trim(), ch => `<span>${esc(ch)}</span>`).join("");
    stage += `<span class="gvs">&gt;</span>` +
      `<span class="gf gr"><b>${letters}</b><i class="gcaret" aria-hidden="true"></i>` +
      `<span class="gbub"><i class="gspin" aria-hidden="true"></i>${t("Сервер занят, попробуйте позже")}</span></span>`;
  }
  return `<div class="greet${versus ? " versus" : ""}">` +
    `<div class="garena" aria-hidden="true"><i class="gaura l"></i><i class="gaura r"></i><i class="gspot"></i></div>` +
    `<canvas class="gfx" aria-hidden="true"></canvas>` +
    `<h3 class="gstage">${stage}</h3>` +
    `<button class="btn p" data-a="closem">${t("Понятно")}</button></div>`;
}

/**
 * Длинные имена уменьшают шрифт, чтобы сцена уместилась в одну строку. Ширину считаем по самим
 * именам, а не по scrollWidth: в него попал бы пузырь, который нарочно выступает над соперником.
 */
function fitGreeting(root) {
  const stage = root.querySelector(".gstage");
  const first = stage.firstElementChild, last = stage.lastElementChild;
  const used = last.offsetLeft + last.offsetWidth - first.offsetLeft;
  const ratio = root.clientWidth / used;
  if (ratio < 1) stage.style.fontSize = `${parseFloat(getComputedStyle(stage).fontSize) * ratio * .96}px`;
}

/**
 * Анимация по шагам с абсолютным временем: [{ at: мс, ...кадр }]. Кадры, где свойство не указано,
 * его не трогают (браузер ведёт свойство между кадрами, где оно есть). fill: "both" держит первый
 * кадр до старта и последний после — последний кадр совпадает с финальной раскладкой из CSS.
 */
function animateSteps(el, steps) {
  if (!el) return;
  const start = steps[0].at, span = steps[steps.length - 1].at - start;
  el.animate(steps.map(({ at, ...frame }) => ({ ...frame, offset: (at - start) / span })),
    { delay: start, duration: span, fill: "both" });
}

/**
 * Расписание набора имени: [{ at, n }] — с момента at видно n букв. Буквы идут неровно, а на трёх
 * четвертях имени — заминка: последняя буква стирается и набирается заново.
 */
function typingPlan(length, start) {
  const plan = [];
  const slip = Math.max(2, Math.round(length * .75));
  let at = start;
  for (let n = 1; n <= length; n++) {
    plan.push({ at, n });
    if (n == slip && n < length) {
      plan.push({ at: at += 300, n: n - 1 });
      plan.push({ at: at += 220, n });
    }
    at += 110 + (n % 3) * 45;
  }
  return plan;
}

/** Сценка ещё на экране? closeModal только прячет окно, а не удаляет его содержимое. */
const greetAlive = el => el.isConnected && !el.closest("#bd").hidden;

function playGreeting(root) {
  const T = GREET_T, A = GREET_AFTER, E = GREET_EASE, PAD = 26;   // фон и canvas выходят за .greet на поля окна
  const q = s => root.querySelector(s);
  const left = q(".gl"), right = q(".gr"), vs = q(".gvs");

  // Геометрия финальной раскладки относительно .greet. offset* не учитывают transform —
  // ни анимацию появления окна, ни наши кадры, поэтому меряем один раз и заранее
  const box = el => {
    let x = 0, y = 0;
    for (let n = el; n && n != root; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  };
  const L = box(left);
  const fx = greetFx(q(".gfx"), root.offsetWidth + PAD * 2, root.offsetHeight + PAD * 2, PAD);
  const at = (ms, fn) => setTimeout(() => greetAlive(root) && fn(), ms);

  // --- Прожектор загорается и пару раз мигает, как настоящая лампа; под ним выходит победитель
  const spot = q(".gspot");
  spot.style.left = `${L.x + L.w / 2 + PAD}px`;   // .gspot лежит в .garena, а та начинается на полях окна
  animateSteps(spot, [
    { at: T.light, opacity: 0, transform: "translateX(-50%) scaleY(.2)", easing: E.settle },
    { at: T.light + 160, opacity: .9, transform: "translateX(-50%) scaleY(1)" },
    { at: T.light + 220, opacity: .3 },
    { at: T.light + 300, opacity: 1 },
    { at: T.light + 360, opacity: .55 },
    { at: T.light + 520, opacity: 1 }
  ]);
  animateSteps(left, [
    { at: T.enter, transform: "translateY(22px) scale(.86)", opacity: 0, filter: "blur(6px)", easing: E.bounce },
    { at: T.enter + 520, transform: "translateY(0) scale(1)", opacity: 1, filter: "blur(0px)" }
  ]);
  animateSteps(q(".gaura.l"), [
    { at: T.light, transform: "translate(-50%, -50%) scale(.5)", opacity: 0, easing: E.settle },
    { at: T.enter + 520, transform: "translate(-50%, -50%) scale(1.25)", opacity: .55 }
  ]);
  at(T.sparkle, () => fx.twinkles(L));
  animateSteps(q(".greet > .btn"), [
    { at: T.btn, transform: "translateY(14px) scale(.92)", opacity: 0, easing: E.bounce },
    { at: T.btn + 320, transform: "translateY(0) scale(1)", opacity: 1 }
  ]);
  if (!right) return;

  // --- «>» выскакивает между ними
  animateSteps(vs, [
    { at: T.vs, transform: "scale(0) rotate(-90deg)", opacity: 0, easing: E.bounce },
    { at: T.vs + 380, transform: "scale(1) rotate(0deg)", opacity: 1 }
  ]);

  // --- Соперник «печатает» имя: показываем буквы обрезкой, курсор едет за последней
  const name = right.firstElementChild, letters = [...name.children], width = name.offsetWidth;
  const edge = n => n ? letters[n - 1].offsetLeft + letters[n - 1].offsetWidth - name.offsetLeft : 0;
  const plan = typingPlan(letters.length, T.type);
  const typed = plan[plan.length - 1].at;
  animateSteps(name, [
    { at: T.caret, clipPath: `inset(0 ${width}px 0 0)`, easing: "step-end" },
    ...plan.map(s => ({ at: s.at, clipPath: `inset(0 ${width - edge(s.n)}px 0 0)`, easing: "step-end" }))
  ]);
  const caret = q(".gcaret");
  caret.style.left = `${name.offsetLeft}px`;
  animateSteps(caret, [
    { at: T.caret, visibility: "hidden", transform: "translateX(0px)", easing: "step-end" },
    { at: T.caret + 1, visibility: "visible", easing: "step-end" },
    ...plan.map(s => ({ at: s.at, transform: `translateX(${edge(s.n)}px)`, easing: "step-end" })),
    { at: typed + A.bubble, visibility: "visible", easing: "step-end" },
    { at: typed + A.bubble + 1, visibility: "hidden" }
  ]);
  animateSteps(q(".gaura.r"), [
    { at: T.caret, transform: "translate(-50%, -50%) scale(.5)", opacity: 0, easing: E.settle },
    { at: T.type + 300, transform: "translate(-50%, -50%) scale(.9)", opacity: .35 },
    { at: typed + A.sag, transform: "translate(-50%, -50%) scale(.9)", opacity: .35, easing: E.settle },
    { at: typed + A.sag + 700, transform: "translate(-50%, -50%) scale(.5)", opacity: .1 }
  ]);

  // --- «Сервер занят…», «>» тычет в соперника, тот сникает и выцветает
  animateSteps(q(".gbub"), [
    { at: typed + A.bubble, transform: "scale(0)", opacity: 0, easing: E.bounce },
    { at: typed + A.bubble + 380, transform: "scale(1)", opacity: 1 }
  ]);
  vs.animate([0, 7, 0, 7, 0, 7, 0].map((x, i) => ({ transform: `translateX(${x}px) rotate(${x * 1.4}deg)`, offset: i / 6 })),
    { delay: typed + A.poke, duration: 620, easing: "ease-in-out", composite: "add" });
  animateSteps(right, [
    { at: typed + A.sag, transform: "translateY(0px) rotate(0deg) scale(1)", easing: "ease-in-out" },
    { at: typed + A.sag + 260, transform: "translateY(4px) rotate(7deg) scale(.84)", easing: "ease-in-out" },
    { at: typed + A.sag + 520, transform: "translateY(2px) rotate(3deg) scale(.87)", easing: "ease-in-out" },
    { at: typed + A.sag + 760, transform: "translateY(3px) rotate(5deg) scale(.86)" }
  ]);
  animateSteps(name, [   // отдельная анимация того же элемента — фильтр не мешает обрезке
    { at: typed + A.sag, filter: "grayscale(0) brightness(1)", opacity: 1 },
    { at: typed + A.sag + 600, filter: "grayscale(.75) brightness(.85)", opacity: .8 }
  ]);

  // --- Победитель хихикает: слова «ха-ха» и подрагивание от смеха; повторяется, пока окно открыто
  const giggle = count => {
    fx.laugh(L.x + L.w / 2, L.y, count, L.w);
    left.animate([0, -3, 1, -2, 0].map((y, i) => ({ transform: `translateY(${y}px)`, offset: i / 4 })),
      { duration: 520, composite: "add" });
    at(GREET_LAUGH_EVERY, () => giggle(3));
  };
  at(typed + A.laugh, () => giggle(6));
}

/**
 * Частицы сценки на canvas: искорки вокруг победителя и всплывающие «ха-ха».
 * Координаты — относительно .greet (pad — на сколько canvas выходит за неё). Цикл кадров
 * останавливается сам, как только окно закрыли (см. greetAlive).
 */
function greetFx(canvas, width, height, pad) {
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.scale(dpr, dpr);

  // В светлой теме сложение цветов («lighter») выбелило бы искорки до невидимости
  const glowMode = document.documentElement.dataset.eff == "light" ? "source-over" : "lighter";
  const rnd = (min, max) => min + Math.random() * (max - min);
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const parts = [];
  const add = p => parts.push({ age: 0, rot: 0, spin: 0, ...p, x: p.x + pad, y: p.y + pad });
  let sparkleAround = null, sparkleDebt = 0, last = performance.now();

  const fx = {
    /** Искорки вокруг прямоугольника { x, y, w, h } — пока окно открыто. */
    twinkles(rect) { sparkleAround = rect; },

    /** «Ха-ха» над точкой: слова всплывают по очереди, покачиваясь, и тают. */
    laugh(x, y, count, spread) {
      for (let i = 0; i < count; i++)
        add({ kind: "laugh", x: x + rnd(-spread / 2, spread / 2), y: y + rnd(-2, 8), vx: rnd(-14, 14), vy: rnd(-70, -45),
          age: -i * .14, life: rnd(1.1, 1.6), size: rnd(12, 17), rot: rnd(-.3, .3), spin: rnd(-.4, .4),
          text: pick(GREET_LAUGHS), color: pick(["#d97757", "#ffb27a", "#ffcf5c"]), phase: rnd(0, 6) });
    }
  };

  function spawn(dt) {
    if (!sparkleAround) return;
    const r = sparkleAround;
    for (sparkleDebt += dt * 4; sparkleDebt >= 1; sparkleDebt--)
      add({ kind: "twinkle", x: rnd(r.x - 18, r.x + r.w + 18), y: rnd(r.y - 16, r.y + r.h + 10), vx: 0, vy: -6,
        life: rnd(.7, 1.1), size: rnd(3, 7), color: pick(["#ffffff", "#ffcf5c", "#ffd9b8"]) });
  }

  function draw(p, progress) {   // progress — прожитая доля жизни, 0 → 1
    switch (p.kind) {
      case "twinkle": {
        // Четырёхлучевая звёздочка: вырастает и гаснет
        const r = p.size * Math.sin(Math.PI * progress);
        ctx.globalCompositeOperation = glowMode;
        ctx.fillStyle = p.color;
        ctx.globalAlpha = .22;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = .95;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r);
        ctx.quadraticCurveTo(p.x, p.y, p.x + r, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + r);
        ctx.quadraticCurveTo(p.x, p.y, p.x - r, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - r);
        ctx.fill();
        break;
      }
      case "laugh":
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = Math.min(1, progress * 6) * Math.min(1, (1 - progress) * 2.5);   // быстро проявляется, плавно тает
        ctx.fillStyle = p.color;
        ctx.font = `700 ${p.size}px Unbounded, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillText(p.text, 0, 0);
        ctx.restore();
        break;
    }
  }

  function frame(now) {
    if (!greetAlive(canvas)) return;   // окно закрыли — новых кадров не просим
    const dt = Math.min(.05, (now - last) / 1000);
    last = now;
    spawn(dt);
    ctx.clearRect(0, 0, width, height);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.age += dt;
      if (p.age < 0) continue;   // ещё ждёт своей очереди
      if (p.age >= p.life) { parts.splice(i, 1); continue; }
      p.x += p.vx * dt + (p.kind == "laugh" ? Math.sin(p.age * 5 + p.phase) * .4 : 0);
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      draw(p, p.age / p.life);
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return fx;
}


/* ==========================================================================
   Переходы и общие операции для действий
   ========================================================================== */

function go(view, param) {
  S.v = param === undefined ? [view] : [view, param];
  scrollTo({ top: 0, behavior: "instant" });
  render();
}

/** Страница исполнителя, альбома или плейлиста; trackId — прокрутить к этому треку. */
function open(type, id, trackId) {
  S.v = [type == "ar" ? "artist" : type == "al" ? "album" : "pl", id];
  if (!trackId) scrollTo({ top: 0, behavior: "instant" });   // сразу сверху: страница появляется на месте
  render();
  if (trackId) requestAnimationFrame(() => focusTrack(trackId));
}

/** Прокручивает так, чтобы трек оказался по центру экрана, и подсвечивает его. */
function focusTrack(id) {
  const row = $(`#mn .tr[data-play="${id}"]`);
  if (!row) return scrollTo({ top: 0, behavior: "instant" });
  // позиция по offsetTop, а не getBoundingClientRect: строки в этот момент ещё «въезжают» через transform
  let top = 0;
  for (let n = row; n; n = n.offsetParent) top += n.offsetTop;
  const y = Math.max(0, top + row.offsetHeight / 2 - innerHeight / 2);
  // короткая страница: добавляем место снизу, чтобы трек мог встать по центру
  const view = $("#mn .v"), lack = y + innerHeight - document.documentElement.scrollHeight;
  if (view && lack > 0) view.style.paddingBottom = (parseFloat(getComputedStyle(view).paddingBottom) || 0) + lack + "px";
  scrollTo({ top: y, behavior: "smooth" });
  restartAnimation(row, "flash");
}

/** Элемент — в нижней панели плеера на телефоне (там она открывает плеер на весь экран). */
const inMiniPlayer = el => isPhone() && !!(el && el.closest && el.closest("#player"));

/** Переход на страницу из полноэкранного плеера начинается с выхода из него. */
function leaveFs() {
  if (fsOn()) A.fsx();
}

/** Обратная связь для модератора: новые и учтённые сообщения (status — какой раздел загрузить). */
async function loadFeedback(status = "open") {
  if (S.role != "mod") return;
  try {
    const r = await api("/mod/feedback?status=" + status);
    S.fb = S.fb || { open: null, done: null, openCount: 0, doneCount: 0 };
    S.fb[status] = r.items;
    S.fb.openCount = r.openCount;
    S.fb.doneCount = r.doneCount ?? (S.fb.done || []).length;
  } catch (e) {
    toast(e.message);
  }
  if (onView("mod")) render();
}

async function loadMod() {
  if (S.role != "mod") return;
  loadFeedback();   // счётчик новых сообщений на вкладке
  if (S.mt == "stats") loadStats();
  S.users = null;
  try {
    S.users = await api("/mod/users");
  } catch (e) {
    toast(e.message);
    S.users = [];
  }
  if (onView("mod")) render();
}

/** Играет список с первого трека, у которого есть аудиофайл. */
function playList(ids, label) {
  const list = playable(ids);
  if (!list.length) return toast(ids.length ? t("У этих треков пока нет аудиофайлов") : t("Здесь пока нет треков"));
  play(list[0], list);
  if (label) toast(label);
}

/** Сохраняет порядок треков; при ошибке подтягивает плейлисты с сервера заново. */
async function savePlaylistTracks(p) {
  await act(() => api(`/playlists/${p.id}/tracks`, { method: "PUT", body: { trackIds: p.tr } }), () => loadPlaylists().then(rerender));
}

/** Перерисовывает экраны, где видны плейлисты. */
function refreshPlaylists() {
  if (S.ready && onView("pl", "lib")) render();
}

/** Кладёт плейлист из ответа сервера в PL (заменяет или добавляет в начало). */
function upsertPlaylist(r) {
  const p = mapPlaylist(r), i = PL.findIndex(x => x.id == p.id);
  if (i < 0) PL.unshift(p); else PL[i] = p;
  return p;
}

/** Убирает треки из всех локальных списков после удаления на сервере. */
function forgetTracks(ids) {
  T = T.filter(x => !ids.includes(x.id));
  PL.forEach(p => { p.tr = p.tr.filter(id => !ids.includes(id)); });
  ids.forEach(id => S.liked.delete(id));
  S.hist = S.hist.filter(id => !ids.includes(id));
  S.q = S.q.filter(id => !ids.includes(id));
  QUEUE.list = QUEUE.list.filter(id => !ids.includes(id));
  QUEUE.pos = Math.max(0, QUEUE.list.indexOf(S.cur));
  QUEUE.added = 0;
  QUEUE.v++;
  if (!ids.includes(S.cur)) return;

  audio.pause();
  S.play = false;
  audio.removeAttribute("src");
  audio.dataset.src = "";
  const first = T.find(canPlay) || T[0];
  S.cur = first ? first.id : null;
  S.pos = 0;
  S.np = "";
}

/**
 * Плавное раскрытие и сворачивание блока с остальными треками списка — так же, как у сеток карточек
 * (toggleFold): высота меняется по той же кривой, строки появляются волной сверху вниз,
 * а при сворачивании нижние уходят первыми, пока край блока наезжает на них.
 */
function toggleMore(btn, key) {
  const wrap = $(`#mn [data-xk="${key}"]`);
  if (!wrap || wrap._busy) return;
  const open = !S.ex[key];
  S.ex[key] = open;
  swapText(btn, open ? t("Свернуть") : t("Показать ещё ") + btn.dataset.n);
  if (reduceMotion()) {
    wrap.classList.toggle("open", open);
    return;
  }

  wrap._busy = true;
  // порядковый номер строки для волны (как --e у карточек сетки)
  wrap.querySelectorAll("li").forEach((li, i) => li.style.setProperty("--e", String(Math.min(i, 17))));
  if (open) {
    wrap.classList.add("open");
    const h = wrap.scrollHeight, sec = foldSeconds(h);
    wrap.style.height = "0px";
    void wrap.offsetHeight;
    wrap.classList.add("opening");
    runHeightTransition(wrap, h, `height ${sec}s ${FOLD_EASE},visibility 0s`, sec, () => wrap.classList.remove("opening"));
  } else {
    const h = wrap.offsetHeight, sec = foldSeconds(h);
    wrap.style.height = h + "px";
    void wrap.offsetHeight;
    wrap.classList.add("closing");
    runHeightTransition(wrap, 0, `height ${sec}s ${FOLD_EASE},visibility 0s`, sec, () => wrap.classList.remove("open", "closing"));
  }
}

/** Общая кривая и длительность раскрытия для сеток и списков: чем больше путь, тем дольше, но не дольше 1 с. */
const FOLD_EASE = "cubic-bezier(.25,.8,.25,1)";
const foldSeconds = dh => Math.min(1, .55 + Math.abs(dh) / 1800);

/** Раскрытие рядов сетки: высота меняется плавно, карточки появляются волной. */
function toggleFold(btn, key) {
  const grid = btn.previousElementSibling;
  if (!grid || grid._busy) return;
  const open = !S.ex[key];
  S.ex[key] = open;
  const cols = foldCols(grid), tail = [...grid.children].slice(cols, foldCap(grid, cols));
  swapText(btn, open ? t("Свернуть") : t("Показать ещё"));
  if (reduceMotion()) {
    grid.classList.toggle("open", open);
    foldInit();
    return;
  }

  grid._busy = true;
  tail.forEach((c, i) => c.style.setProperty("--e", String(Math.min(i, 17))));
  if (open) {
    const from = grid.offsetHeight;
    grid.classList.add("open");
    tail.forEach(c => {
      c.classList.remove("fh", "lv");
      c.classList.add("ent");
    });
    slideHeight(grid, from, grid.offsetHeight);
  } else {
    // конечная высота — замер с мгновенно скрытым хвостом
    const from = grid.offsetHeight;
    tail.forEach(c => c.classList.add("fh"));
    const to = grid.offsetHeight;
    tail.forEach(c => {
      c.classList.remove("fh", "ent");
      c.classList.add("lv");
    });
    slideHeight(grid, from, to, () => {
      grid.classList.remove("open");
      tail.forEach(c => {
        c.classList.remove("lv");
        c.classList.add("fh");
      });
    });
  }
}

const findUser = id => (S.users || []).find(u => u.userId == id);
const replaceUser = (id, user) => { S.users = S.users.map(u => u.userId == id ? user : u); };


/* ==========================================================================
   Действия: A[data-a](элемент, data-id)
   ========================================================================== */

const A = {
  // --- навигация
  home() { go("home"); },
  /** Лого: полная перезагрузка сайта сразу на главную (сохранённый экран и прокрутка сбрасываются). */
  reload() {
    try {
      sessionStorage.setItem("echo.view", JSON.stringify(["home"]));
      sessionStorage.removeItem("echo.scroll");
    } catch { }
    location.assign(location.pathname + location.search);
  },
  nav(_, id) {
    go(id);
    if (id == "mod") loadMod();
  },
  open(el) { open(el.dataset.t, el.dataset.id); },
  // новая страница сразу открывается сверху и появляется на месте, без прокрутки через весь список
  gen(_, name) { go("genre", name); },
  hourpg() { go("hour"); },
  mix(_, id) { go("mix", id); },
  /** К альбому трека, с прокруткой к нему. */
  gotr(_, id) {
    const x = track(id);
    if (!x) return;
    leaveFs();
    open("al", x.al, x.id);
  },
  /** К исполнителю трека. Из меню трека с несколькими исполнителями из каталога — выбор, к кому. */
  goar(el, id) {
    const x = track(id);
    if (!x) return;
    const pages = trackArtists(x).filter(a => a.id);
    if (pages.length > 1 && el && el.closest && el.closest("#menu"))
      return menuAt(S.mr, [t("Исполнители"), ...pages.map(a => [a.n, "goarid", a.id])]);
    if (!x.ar) return;
    leaveFs();
    open("ar", x.ar);
  },
  /** К исполнителю по id — имя в подписи трека (основной или приглашённый исполнитель). */
  goarid(el, id) {
    if (inMiniPlayer(el)) return A.fs(el);
    if (!catalogArtist(+id)) return;
    leaveFs();
    open("ar", +id);
  },
  // На телефоне нижняя панель маленькая: нажатие на обложку или название открывает плеер на весь экран
  gocur(el) { if (inMiniPlayer(el)) A.fs(el); else A.gotr(null, S.cur); },
  goarcur(el) { if (inMiniPlayer(el)) A.fs(el); else A.goar(null, S.cur); },
  goalcur(el) {
    if (inMiniPlayer(el)) return A.fs(el);
    const x = track(S.cur);
    if (!x) return;
    leaveFs();
    open("al", x.al);
  },
  stab(_, id) {
    S.st = id;
    const input = $("#sq");
    $("#sres").innerHTML = searchBody(input ? input.value : "");
    stagger();
    foldInit();
    ui();
  },
  more: toggleMore,
  fold: toggleFold,
  zoom(el) { zoomIn(el); },
  retry() {
    S.err = "";
    S.ready = false;
    render();
    boot();
  },

  // --- воспроизведение
  playc(el) { listen(el, tracksOf(el.dataset.t, el.dataset.id)); },

  // --- очередь
  queue: toggleQueue,
  qnext: (_, value) => enqueueValue(value, "next"),
  qadd: (_, value) => enqueueValue(value, "queue"),
  qend: (_, value) => enqueueValue(value, "end"),
  /** Строка очереди: играющий трек — пауза, остальные включаются со своей позиции. */
  qplay(el) {
    const i = +el.dataset.qi;
    if (i == QUEUE.pos) return toggle();
    playAt(i);
  },
  /** Строка сначала плавно схлопывается, потом трек убирается из очереди. */
  qrm(el) {
    const row = el.closest(".qr");
    row.classList.add("qout");
    setTimeout(() => dequeueAt(+row.dataset.qi), 200);
  },
  qclr() { clearUpcoming(); },
  /** Трек из продолжения под очередью: он встаёт в очередь и играет, очередь становится волной. */
  qauto(_, i) {
    const ids = AUTO.next.slice();
    if (!ids[+i]) return;
    startStreamAt(ids, +i);
  },
  /** Переключатель автопродолжения под очередью. */
  autoplay() {
    AUTO.on = !AUTO.on;
    try { localStorage.setItem("echo.autoplay", AUTO.on ? "1" : "0"); } catch { }
    resetContinuation();
    prefetchContinuation();
    refreshAutoView();
    toast(AUTO.on ? t("Автопродолжение включено") : t("Автопродолжение выключено"), "autoplay");
  },
  /** Радио по треку или исполнителю: value — "tr" + id или "ar" + id. */
  radio(_, value) { startRadio(value); },
  alm(el, id) { menuAt(el.getBoundingClientRect(), albumMenu(id)); },
  arm(el, id) { menuAt(el.getBoundingClientRect(), artistMenu(id)); },
  // --- «Не рекомендовать»
  notr: (_, id) => toggleDislike("tr", +id),
  noar: (_, id) => toggleDislike("ar", +id),
  /** «Вернуть» в окне скрытого: value — "tr12" или "ar5". */
  undis: (_, value) => toggleDislike(String(value).slice(0, 2), +String(value).slice(2)),
  dislikes() { modal(dislikesModal()); },
  alinfo(_, id) { modal(albumAboutModal(album(+id))); },
  playids(el, ids) { listen(el, String(ids).split(",").map(Number).filter(Boolean)); },
  toggle,
  next: () => step(1),
  prev: () => step(-1),
  likecur() { toggleTrackLike(S.cur); },
  shuf() {
    S.sh = !S.sh;
    reorderForShuffle();   // новый порядок начинается с текущего трека
    try { localStorage.setItem("echo.sh", S.sh ? "1" : "0"); } catch { }
    ui();
    toast(S.sh ? t("Перемешивание включено") : t("Перемешивание выключено"), "shuffle");
  },
  /** Повтор по кругу: выключен → трек → вся очередь → выключен. */
  rpt() {
    S.rp = [2, 0, 1][S.rp];
    try { localStorage.setItem("echo.rp", String(S.rp)); } catch { }
    ui();
    refreshAutoView();          // под очередью: с повтором продолжения нет
    prefetchContinuation();
    toast([t("Повтор выключен"), t("Повтор очереди включён"), t("Повтор трека включён — он будет играть по кругу")][S.rp], "repeat");
  },
  /** el — кнопка, которой открыли: круг раскрытия начинается из неё (с клавиатуры — от нижней панели). */
  fs(el) {
    if (!track(S.cur)) return;
    document.body.classList.add("fs-on");
    const fs = $("#fs");
    const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    fs.style.setProperty("--ox", r ? r.left + r.width / 2 + "px" : "50%");
    fs.style.setProperty("--oy", r ? r.top + r.height / 2 + "px" : "100%");
    fs.hidden = false;
    renderFullscreen();
    ui();
    fsShowControls();
    S.fsP = null;
    fs.classList.remove("out", "vz");
    requestAnimationFrame(() => requestAnimationFrame(() => fs.classList.add("vz")));   // запуск анимации появления
    try {
      const req = fs.requestFullscreen && fs.requestFullscreen();
      if (req && req.catch) req.catch(() => { });
    } catch { }
  },
  fsx() {
    const fs = $("#fs");
    if (fs.hidden || fs.classList.contains("out")) return;
    fs.classList.add("out");
    fs.classList.remove("vz");
    $("#menu").hidden = true;   // меню «⋯» относилось к полноэкранному плееру — закрывается вместе с ним
    try {
      if (document.fullscreenElement) {
        const exit = document.exitFullscreen();
        if (exit && exit.catch) exit.catch(() => { });
      }
    } catch { }
    setTimeout(() => {   // после анимации исчезновения
      document.body.classList.remove("fs-on");
      fs.hidden = true;
      fs.classList.remove("out", "ui");
      S.fk = null;
    }, 600);
  },

  // --- аккаунт и оформление
  login() {
    S.auth = "in";
    showAuth();
  },
  reg() {
    S.auth = "reg";
    showAuth();
  },
  forgot() {
    S.auth = "forgot";
    showAuth();
  },
  /** «Код не пришёл? Написать модератору» — с шага ввода кода (регистрация или новый пароль). */
  codehelp() {
    S.helpBack = S.auth == "reset" ? "reset" : "code";
    S.auth = "help";
    showAuth();
  },
  /** Обратно к вводу кода: отсчёт до повторной отправки продолжается с того же места. */
  codeback() {
    S.auth = S.helpBack || "code";
    showAuth();
    startResendTimer(Math.max(0, (S.resendAt - Date.now()) / 1000));
  },
  async resend(el, purpose) {
    el.disabled = true;
    const r = await act(() => api("/auth/code/resend", { method: "POST", body: { email: S.authMail, purpose } }));
    if (r && S.codeInConsole !== (r.codeInConsole === true)) showCodeStep(S.auth, r);
    else startResendTimer(r ? r.resendIn : 0);
    if (r) toast(t(S.codeInConsole ? "Код выведен в консоль сервера" : "Новый код отправлен"));
  },
  avm() {
    const drop = $("#dr");
    drop.hidden = !drop.hidden;
  },
  set() { modal(settingsModal()); },
  keys() { modal(hotkeysModal(), "mk"); },
  // --- обратная связь
  fb() {
    if (requireLogin(t("Войдите, чтобы отправить идею, сообщить о проблеме или попросить добавить музыку"))) return;
    modal(feedbackModal(), "fbm");
    startFeedbackCooldown();
  },
  /** Переключение «Идея / Проблема» без перерисовки окна — введённый текст сохраняется. */
  fbk(_, kind) {
    S.fbKind = kind;
    const box = $("#bd .fbw");
    if (!box) return;
    box.dataset.kind = kind;
    box.querySelectorAll(".fbt").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.id == kind)));
    const text = box.querySelector("textarea");
    text.placeholder = feedbackPlaceholder(kind);
    box.querySelector(".fbh").textContent = t(FEEDBACK[kind].hint);
    text.focus();
  },
  fbv(_, id) {
    S.fbv = id;
    render();
    if (!S.fb || !S.fb[id]) loadFeedback(id);
  },
  /** «Учтено» — сначала подтверждение с цитатой сообщения. */
  fbok(_, id) {
    const f = ((S.fb && S.fb.open) || []).find(x => x.feedbackID == id);
    if (!f) return;
    modal(`<h3>${t("Отметить как учтённое?")}</h3><p class="lead" style="margin:0;max-width:none">` +
      `${t("Сообщение от {name} перейдёт в раздел «Учтённые».", { name: `<b>${esc(f.username)}</b>` })}</p><blockquote class="fbq">${esc(f.text.length > 220 ? f.text.slice(0, 220) + "…" : f.text)}</blockquote>` +
      `<div class="mact"><button class="btn g" data-a="closem">${t("Отмена")}</button><button class="btn p" data-a="fbdo" data-id="${id}">${t("Учтено")}</button></div>`);
  },
  fbdo: (el, id) => resolveFeedback(el, id, true),
  fbback: (el, id) => resolveFeedback(el, id, false),

  /** «Убрать» обложку в окне плейлиста: применяется при сохранении, выбор нового файла его отменяет. */
  rmcv(el) {
    const form = el.closest("form");
    form.querySelector("[name=rc]").value = "1";
    form.querySelector("[data-cvh]").textContent = t("Своя обложка будет убрана после сохранения");
    el.remove();
  },

  /** «Убрать аватар» сначала спрашивает подтверждение; «Отмена» возвращает к настройкам. */
  rmav() {
    modal(`<h3>${t("Удалить аватар?")}</h3><p class="lead" style="margin:0;max-width:none">${t("Вы действительно хотите удалить аватар?")} ` +
      `${t("Загрузить новый можно в любой момент.")}</p>` +
      `<div class="mact"><button class="btn g" data-a="set">${t("Отмена")}</button><button class="btn d" data-a="rmavok">${t("Удалить")}</button></div>`);
  },
  async rmavok(el) {
    el.disabled = true;
    const r = await act(() => api("/users/me", { method: "PUT", body: { avatarUrl: "" } }));
    if (!r) return void (el.disabled = false);
    setUser(r.user);
    renderHeader();
    modal(settingsModal());   // кнопки «Убрать» больше нет — пока не загрузят новый аватар
    toast(t("Аватар удалён"));
  },
  out() {
    // Сервер отзывает токен: если его успели скопировать, им уже не войти. Ответа не ждём —
    // api() берёт токен сразу при вызове, поэтому endSession ниже ему не мешает
    api("/auth/logout", { method: "POST" }).catch(() => { });
    becomeGuest();
    toast(t("Вы вышли из аккаунта"));
  },
  /** «Моя страница» в меню профиля — так её видят другие. */
  me() { go("user", S.userId); },
  /** Страница пользователя (автор плейлиста). */
  user(_, id) { go("user", +id); },
  /** «Выйти на других устройствах» — сначала подтверждение. */
  logoutall() {
    modal(`<h3>${t("Выйти на других устройствах?")}</h3><p class="lead" style="margin:0;max-width:none">` +
      `${t("Аккаунт закроется везде, где вы входили, кроме этого устройства. Пароль останется прежним.")}</p>` +
      `<div class="mact"><button class="btn g" data-a="set">${t("Отмена")}</button><button class="btn p" data-a="logoutallok">${t("Выйти")}</button></div>`);
  },
  async logoutallok(el) {
    el.disabled = true;
    const r = await act(() => api("/auth/logout-others", { method: "POST" }));
    if (!r) return void (el.disabled = false);
    // прежние токены больше не действуют — этому устройству сервер выдал новый
    S.token = r.token;
    localStorage.setItem("echo.token", S.token);
    modal(settingsModal());
    toast(r.message);
  },
  /** «Удалить аккаунт» — окно с предупреждением и паролем (FORMS.delme). */
  delme() {
    modal(`<h3>${t("Удалить аккаунт?")}</h3><form ${MODAL_FORM} data-f="delme">` +
      `<p class="lead" style="margin:0;max-width:none">${t("Аккаунт {name} будет удалён вместе с плейлистами, лайками, историей прослушиваний и отправленными сообщениями. Восстановить его будет нельзя.", { name: `<b>${esc(S.name)}</b>` })}</p>` +
      field(t("Пароль"), "pw", "password", 'required autocomplete="current-password"') +
      `<button class="btn d">${t("Удалить аккаунт")}</button><button type="button" class="btn g" data-a="set">${t("Отмена")}</button></form>`);
  },
  theme(_, pref) {
    try { localStorage.setItem("echo.theme", pref); } catch { }
    applyTheme(pref);
    if (S.ready) {
      rerender();
      ui();
    }
    // небо в окне не перерисовывается — светило переезжает к новому положению по CSS
    $$(".sky").forEach(sky => { sky.dataset.pos = pref; });
    $$("[data-a=theme]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.id == pref)));
    renderHeader();
  },
  look() { modal(lookModal()); },
  lang(row, id) {
    const list = row.closest(".lp");
    if (id == LANG || list.classList.contains("busy")) return;   // уже играет или «загружается»
    const keyboard = row.matches(":focus-visible");
    list.classList.add("busy");
    list.querySelectorAll(".lp-row").forEach(r => {
      r.classList.toggle("on", r == row);
      r.querySelector("small").textContent = r == row ? t("Сейчас играет") : t("Включить");
    });
    row.classList.add("load");   // полоска прогресса; язык меняется, когда она дойдёт до конца
    setTimeout(() => setLang(id, keyboard), reduceMotion() ? 0 : LANG_SWITCH_MS);
  },
  closem() { closeModal(); },
  /** Форма альбома: свой цвет убирается, снова — цвет по обложке. */
  clrauto(el) { setAlbumColor(el.closest(".clr"), false); },

  /** «Глазок» в поле пароля: показать или спрятать символы. Курсор и выделение в поле сохраняются. */
  pwt(btn) {
    const input = btn.parentElement.querySelector("input");
    const show = input.type == "password";
    const { selectionStart: from, selectionEnd: to } = input;
    input.type = show ? "text" : "password";
    const hint = t(show ? "Скрыть пароль" : "Показать пароль");
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", hint);
    btn.title = hint;
    btn.innerHTML = icon(show ? "eyeoff" : "eye");
    if (isTouch()) return;   // на телефоне не возвращаем фокус: иначе выезжает клавиатура
    input.focus();
    try { input.setSelectionRange(from, to); } catch { }
  },

  /** Политика конфиденциальности. Окно, из которого её открыли, запоминается вместе с введённым. */
  privacy() {
    const box = !$("#bd").hidden && $("#bd > .m");
    S.privacyBack = box ? {
      html: box.innerHTML,
      cls: box.className.replace(/^m\s*/, ""),
      values: [...box.querySelectorAll("input, select, textarea")].map(el => el.value)
    } : null;
    modal(privacyModal(!!box), "wide");
  },
  /** Назад из политики: то же окно с теми же введёнными значениями (кроме выбранного файла). */
  privback() {
    const back = S.privacyBack;
    S.privacyBack = null;
    if (!back) return closeModal();
    modal(back.html, back.cls);
    $$("#bd > .m input, #bd > .m select, #bd > .m textarea").forEach((el, i) => {
      if (el.type != "file" && back.values[i] != null) el.value = back.values[i];
    });
  },

  // --- медиатека
  allike(_, id) { return toggleLike("al", id); },
  arlike(_, id) { return toggleLike("ar", id); },
  plike(_, id) { return toggleLike("pl", id); },
  /** Вкладки плейлистов: перерисовываем только их содержимое, чтобы страница не прыгала. */
  lptab(_, id) {
    S.lpt = id;
    try { localStorage.setItem("echo.lpt", id); } catch { }
    const box = $("#lpl");
    if (!box) return render();
    box.innerHTML = libraryPlaylists();
    stagger();
    foldInit();
  },
  async clrh(el) {
    el.disabled = true;
    if (!(await clearHistory())) return void (el.disabled = false);
    render();
    toast(t("История очищена"));
  },

  // --- свои плейлисты
  newpl() {
    S.pendAdd = null;
    modal(playlistModal());
  },
  /** Меню плейлиста: свой — правка и удаление, у любого — постановка в очередь. */
  plm(el, id) {
    const p = playlist(id), own = p && p.uid == S.userId && loggedIn();
    menuAt(el.getBoundingClientRect(), [
      ...(own ? [
        [t("Редактировать"), "editM", id],
        ...(p.h && !p.req ? [[t("Подать заявку на разблокировку"), "appealM", id]] : []),
        [t("Удалить плейлист"), "delpl", id],
        "-"
      ] : []),
      ...queueMenuItems("pl" + id)
    ]);
  },
  editM(_, id) { modal(playlistModal(playlist(id))); },
  appealM(_, id) {
    const p = playlist(id);
    if (p) modal(appealModal(p));
  },
  async delpl(_, id) {
    if (!confirm(t("Удалить плейлист?"))) return;
    if (!await act(() => api("/playlists/" + id, { method: "DELETE" }))) return;
    PL = PL.filter(p => p.id != id);
    S.plLiked.delete(+id);
    S.lpt = "mine";
    go("lib");
    toast(t("Плейлист удалён"));
  },

  // --- меню трека
  info: showTrackInfo,
  dl(_, id) { download(id); },
  /** «Добавить в плейлист»: список своих плейлистов, где трека ещё нет. */
  addto(_, id) {
    if (requireLogin(t("Войдите, чтобы добавлять в плейлисты"))) return;
    id = +id;
    const mine = myPlaylists();
    if (!mine.length) {
      S.pendAdd = id;   // плейлистов нет — сразу создаём, и трек попадёт в него
      return modal(playlistModal());
    }
    const free = mine.filter(p => !p.tr.includes(id));
    menuAt(S.mr, [
      free.length ? t("Добавить в плейлист") : t("Трек уже во всех ваших плейлистах"),
      ...free.map(p => [p.n, "addpl", p.id + ":" + id]),
      "-",
      [t("＋ Новый плейлист"), "addnew", id]
    ]);
  },
  addnew(_, id) {
    S.pendAdd = +id;
    modal(playlistModal());
  },
  /** value — «плейлист:трек». */
  async addpl(_, value) {
    const [pid, tid] = String(value).split(":").map(Number), p = playlist(pid);
    if (!p) return;
    if (p.tr.includes(tid)) return toast(t("Этот трек уже в «") + p.n + "»");
    p.tr.push(tid);
    refreshPlaylists();
    toast(t("Добавлено в «") + p.n + "»");
    await act(() => api(`/playlists/${pid}/tracks/${tid}`, { method: "POST" }), () => {
      p.tr = p.tr.filter(x => x != tid);
      refreshPlaylists();
    });
  },
  /** «Убрать из плейлиста»: если трек в нескольких плейлистах — спрашиваем, из какого. */
  rmto(_, id) {
    id = +id;
    const containing = myPlaylists().filter(p => p.tr.includes(id));
    if (!containing.length) return toast(t("Этого трека нет в ваших плейлистах"));
    if (containing.length == 1) return A.rmpl(null, containing[0].id + ":" + id);
    menuAt(S.mr, [t("Убрать из плейлиста"), ...containing.map(p => [p.n, "rmpl", p.id + ":" + id])]);
  },
  async rmpl(_, value) {
    const [pid, tid] = String(value).split(":").map(Number), p = playlist(pid);
    if (!p) return;
    const i = p.tr.indexOf(tid);
    if (i < 0) return;
    p.tr.splice(i, 1);
    refreshPlaylists();
    toast(t("Убрано из «") + p.n + "»");
    await act(() => api(`/playlists/${pid}/tracks/${tid}`, { method: "DELETE" }), () => {
      p.tr.splice(i, 0, tid);
      refreshPlaylists();
    });
  },

  // --- модерация: общее
  gomod() {
    go("mod");
    loadMod();
  },
  mt(_, id) {
    S.mt = id;
    render();
    if (id == "fb") loadFeedback("open").then(() => loadFeedback("done"));   // оба раздела — переключение без ожидания
    if (id == "users" && !S.users) loadMod();
    if (id == "stats") loadStats();   // при каждом заходе — свежие цифры
    if (id == "pls") loadPlaylists().then(() => { if (onView("mod") && S.mt == "pls") render(); });
  },
  /** Период статистики: 7, 30 или 90 дней. */
  statdays(_, id) {
    S.statDays = +id;
    render();   // прежний отчёт приглушается и стоит на месте, пока не придёт новый
    loadStats();
  },
  /** Из статистики — к проверке аудиофайлов в разделе треков. */
  statgo() {
    S.mt = "cont";
    S.ct = "tr";
    render();
    const box = $(".achk");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
  },
  ctab(_, id) {
    S.ct = id;
    render();
  },
  /** Раскрыть или свернуть подробности в строке списка. */
  bx(el, id) {
    const box = $("#bx-" + id);
    if (!box) return;
    const show = box.hidden;
    box.hidden = !show;
    S.bx[id] = show;
    el.setAttribute("aria-expanded", String(show));
  },

  // --- модерация: пользователи
  async block(_, id) {
    const u = findUser(id);
    if (!u) return;
    if (!u.isBanned) return modal(banModal(u));
    const r = await act(() => api(`/mod/users/${id}/unban`, { method: "POST" }));
    if (!r) return;
    replaceUser(id, r);
    render();
    toast(t("Пользователь разблокирован"));
  },
  async rav(_, id) {
    const r = await act(() => api(`/mod/users/${id}/reset-avatar`, { method: "POST" }));
    if (!r) return;
    replaceUser(id, r);
    render();
    toast(t("Аватар пользователя сброшен"));
  },
  udel(_, id) {
    const u = findUser(id);
    if (!u) return;
    confirmDelete(t("Удалить пользователя?"),
      t("Пользователь {name} будет удалён вместе с плейлистами, избранным и историей прослушиваний. Это нельзя отменить.", { name: `<b>${esc(u.username)}</b>` }),
      "/mod/users/" + id, () => {
        S.users = S.users.filter(x => x.userId != id);
        PL = PL.filter(p => p.uid != id);
        render();
        toast(t("Пользователь удалён"));
      });
  },

  // --- модерация: плейлисты
  async hide(_, id) {
    const p = playlist(id);
    if (!p) return;
    if (!p.h) return modal(hideModal(p));
    const r = await act(() => api(`/playlists/${id}/unhide`, { method: "POST" }));
    if (!r) return;
    upsertPlaylist(r);
    render();
    toast(t("Плейлист снова виден"));
  },
  rjct(_, id) {
    const p = playlist(id);
    if (p) modal(rejectModal(p));
  },
  /** Удалить чужой плейлист, оставаясь в панели модератора. */
  mdel(_, id) {
    const p = playlist(id);
    if (!p) return;
    confirmDelete(t("Удалить плейлист?"), t("Плейлист {name} пользователя {owner} будет удалён.", { name: `<b>«${esc(p.n)}»</b>`, owner: esc(p.o) }), "/playlists/" + id, () => {
      PL = PL.filter(x => x.id != id);
      render();
      toast(t("Плейлист удалён"));
    });
  },
  /** Удалить чужой плейлист с его страницы. */
  delpub(_, id) {
    const p = playlist(id);
    if (!p) return;
    confirmDelete(t("Удалить плейлист?"), t("Плейлист {name} пользователя {owner} будет удалён из базы.", { name: `<b>«${esc(p.n)}»</b>`, owner: esc(p.o) }), "/playlists/" + id, () => {
      PL = PL.filter(x => x.id != id);
      go("home");
      toast(t("Плейлист удалён из базы"));
    });
  },

  // --- модерация: каталог
  /** Правка и объединение исполнителя из меню его страницы. */
  aredit(_, id) {
    const a = catalogArtist(+id);
    if (a) modal(editArtistModal(a), "wide");
  },
  armerge(_, id) {
    const a = catalogArtist(+id);
    if (a) modal(mergeModal(a), "wide");
  },
  minfo(el, id) {
    const type = el.dataset.t;
    if (type == "tr") return showTrackInfo(null, id);
    const item = (type == "ar" ? AR : AL).find(x => x.id == id);
    if (item) modal(type == "ar" ? artistInfoModal(item) : albumInfoModal(item), "wide");
  },
  medit(el, id) {
    const type = el.dataset.t;
    const item = type == "tr" ? track(id) : (type == "ar" ? AR : AL).find(x => x.id == id);
    if (!item) return;
    const form = { ar: editArtistModal, al: editAlbumModal, tr: editTrackModal }[type];
    modal(form(item), "wide");
  },
  delAr(_, id) {
    const a = AR.find(x => x.id == id);
    if (!a) return;
    const albums = AL.filter(x => x.ar == id), ids = T.filter(x => x.ar == id).map(x => x.id), feats = featTracks(id).length;
    const name = `<b>${esc(a.n)}</b>`;
    const text = (albums.length || ids.length
      ? t("{name} будет удалён вместе с альбомами ({albums}) и треками ({tracks}).", { name, albums: albums.length, tracks: ids.length })
      : t("{name} будет удалён.", { name })) +
      (feats ? " " + t("Из чужих треков, где он приглашён ({n}), он тоже уйдёт.", { n: feats }) : "");
    confirmDelete(t("Удалить исполнителя?"), text, "/artists/" + id, () => {
      forgetTracks(ids);
      AL = AL.filter(x => x.ar != id);
      AR = AR.filter(x => x.id != id);
      T.forEach(x => { x.ft = featsOf(x).filter(f => f.id != id); });
      render();
      reloadArtists();   // приглашённые в его треках могли остаться ни с чем
      toast(t("Исполнитель удалён"));
    });
  },
  delA(_, id) {
    const a = AL.find(x => x.id == id);
    if (!a) return;
    const ids = T.filter(x => x.al == id).map(x => x.id);
    confirmDelete(t("Удалить альбом?"), t(ids.length ? "Альбом {name} будет удалён вместе с треками ({tracks})." : "Альбом {name} будет удалён.", { name: `<b>«${esc(a.n)}»</b>`, tracks: ids.length }), "/albums/" + id, () => {
      forgetTracks(ids);
      AL = AL.filter(x => x.id != id);
      render();
      reloadArtists();
      toast(t("Альбом удалён"));
    });
  },
  delT(_, id) {
    const x = track(id);
    if (!x) return;
    confirmDelete(t("Удалить трек?"), t("Трек {name} будет удалён из базы.", { name: `<b>«${esc(x.t)}»</b>` }), "/tracks/" + id, () => {
      forgetTracks([+id]);
      render();
      reloadArtists();
      toast(t("Трек удалён из базы"));
    });
  },
  audchk: runAudioCheck,
  audcopy: copyAudioCheck
};


/* ==========================================================================
   Лайки
   Сердечко меняется сразу, запрос уходит следом; если сервер ответил
   ошибкой, состояние возвращается.
   ========================================================================== */

async function toggleTrackLike(id) {
  if (requireLogin(t("Войдите, чтобы добавлять в избранное"))) return;
  id = +id;
  const on = !S.liked.has(id);
  if (on) S.liked = new Set([id, ...S.liked]); else S.liked.delete(id);
  ui();
  $$(`[data-like="${id}"],#ph`).forEach(b => {
    if (b.dataset.like == id || (b.id == "ph" && S.cur == id)) restartAnimation(b, "pulse");
  });
  if (onView("lib")) render();
  await act(() => api("/favorites/" + id, { method: on ? "PUT" : "DELETE" }), () => {
    if (on) S.liked.delete(id); else S.liked.add(id);
    ui();
    if (onView("lib")) render();
  });
}

/** Лайк альбома (al), исполнителя (ar) или плейлиста (pl). */
async function toggleLike(kind, id) {
  const cfg = LIKES[kind];
  if (requireLogin(t(cfg.login))) return;
  id = +id;
  const buttons = () => $$(`[data-a=${cfg.action}][data-id="${id}"]`);
  const apply = liked => {
    if (liked) S[cfg.set] = new Set([id, ...S[cfg.set]]); else S[cfg.set].delete(id);
    buttons().forEach(b => {
      b.classList.toggle("on", liked);
      b.title = likeTitle(liked);
    });
  };
  const on = !S[cfg.set].has(id);
  apply(on);
  buttons().forEach(b => restartAnimation(b, "pulse"));
  toast(t(on ? cfg.added : cfg.removed), "like-" + kind + id);
  if (onView("lib")) render();
  await act(() => api(cfg.url(id), { method: on ? "PUT" : "DELETE" }), () => {
    apply(!on);
    if (onView("lib")) render();
  });
}


/* ==========================================================================
   Меню трека: информация и скачивание
   ========================================================================== */

async function showTrackInfo(_, id) {
  id = +id;
  if (!track(id)) return;
  modal(t('<h3>Информация о треке</h3><p class="skel">Загрузка…</p>'));
  const info = await act(() => api(`/tracks/${id}/info`));
  if ($("#bd").hidden) return;   // окно уже закрыли
  if (!info) return closeModal();
  modal(trackInfoModal(info, myPlaylists().filter(p => p.tr.includes(id)).map(p => p.n)));
}

const AUDIO_MIME = { mp3: "audio/mpeg", flac: "audio/flac", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", mp4: "audio/mp4" };

/**
 * Скачивание трека через сервер (нужен вход). В Chrome, Edge и Opera сначала
 * открывается окно «Сохранить как» и файл пишется прямо на диск; в остальных
 * браузерах файл собирается в памяти и сохраняется обычной загрузкой.
 */
async function download(id) {
  const x = track(id);
  if (!loggedIn()) return toast(t("Скачивание доступно после входа"));
  if (!x || !x.url) return toast(t("У трека нет аудиофайла"));
  if (S.dling) return toast(t("Дождитесь окончания текущей загрузки"));

  const ext = (/\.(mp3|flac|wav|ogg|m4a|aac|mp4)(\?|$)/i.exec(x.url) || [null, "mp3"])[1].toLowerCase();
  const name = (artistName(x) + " - " + titleWithFeats(x)).replace(/[\\/:*?"<>|]/g, "").trim() + "." + ext;

  // окно сохранения открываем сразу по клику, пока браузер считает это действием пользователя
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: t("Аудио (.") + ext + ")", accept: { [AUDIO_MIME[ext] || "audio/mpeg"]: ["." + ext] } }]
      });
    } catch (e) {
      if (e && e.name == "AbortError") return;   // пользователь закрыл окно
      handle = null;                             // другая ошибка — обычная загрузка
    }
  }

  S.dling = true;
  const progress = document.createElement("div");
  progress.className = "t";
  progress.style.animation = "ti .3s";
  progress.textContent = t("Скачивание: ") + name;
  host("#toasts").append(progress);

  let writer = null;
  try {
    const res = await fetch(API + "/tracks/" + id + "/download", { headers: { Authorization: "Bearer " + S.token } });
    if (!res.ok) {
      let message = "";
      try { message = (await res.json()).message; } catch { }
      throw Object.assign(new Error(message || t("Ошибка сервера ({n})", { n: res.status })), { status: res.status });
    }

    const total = +res.headers.get("Content-Length") || 0, reader = res.body.getReader();
    let received = 0, shownAt = 0;
    const report = () => {
      if (!total || performance.now() - shownAt < 250) return;
      shownAt = performance.now();
      progress.textContent = t("Скачивание: ") + Math.round(received / total * 100) + "% · " + name;
    };

    if (handle) {
      writer = await handle.createWritable();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.write(value);
        received += value.length;
        report();
      }
      await writer.close();
      writer = null;
    } else {
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        report();
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(parts, { type: res.headers.get("Content-Type") || "audio/mpeg" }));
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    }
    toast(t("Трек скачан: ") + name);
  } catch (e) {
    // не оставляем на диске пустой или недописанный файл
    if (writer) {
      try { await writer.abort(); } catch { }
    }
    if (handle && handle.remove) {
      try { await handle.remove(); } catch { }
    }
    if (e.status == 401 && S.token) {
      endSession();
      toast(t("Сессия истекла. Войдите снова."));
    } else toast(e.status ? e.message : t("Не удалось скачать трек. Проверьте соединение с сервером."));
  } finally {
    progress.remove();
    S.dling = false;
  }
}


/* ==========================================================================
   Формы: FORMS[data-f](форма, поля)
   ========================================================================== */

/*
 * Медиа каталога — аудио, обложки альбомов, аватары исполнителей — хранятся в облаке
 * (Cloudinary и т.п.): формы модератора принимают ссылки. То, что загружают обычные
 * пользователи, — свой аватар и свои обложки плейлистов — выбирается файлом с устройства
 * и хранится на самом сервере: доступа к облаку у них нет. Пустое поле картинки — «без картинки».
 */
const urlField = value => (value || "").trim();

const formFile = (form, name) => form.querySelector(`[name=${name}]`).files[0];

/** Общий финал входа, регистрации и смены пароля: сессия, окно закрыто, экран обновлён. */
async function finishAuth(res) {
  await startSession(res);
  S.auth = "in";
  closeModal();
  if (onView("mod")) S.v = ["home"];
  render();
  toast(res.message);
  showGreeting();   // затем — сообщения модератора
}

/** Загружает свою обложку плейлиста с устройства; возвращает обновлённый плейлист или null при ошибке. */
async function uploadPlaylistCover(p, file) {
  toast(t("Загрузка обложки…"));
  const fd = new FormData();
  fd.append("cover", file);
  const r = await act(() => api(`/playlists/${p.id}/cover`, { method: "POST", body: fd }));
  return r ? upsertPlaylist(r) : null;
}

/** Длительность аудио по метаданным ссылки; 0 — если узнать не удалось. */
function probeDuration(url) {
  return new Promise(resolve => {
    const probe = new Audio();
    let done = false;
    const finish = sec => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      probe.removeAttribute("src");
      resolve(isFinite(sec) && sec > 0 ? sec : 0);
    };
    const timer = setTimeout(() => finish(0), 15000);
    probe.preload = "metadata";
    // У OGG/WebM без длительности в заголовке браузер сначала отдаёт Infinity. Перемотка
    // «в бесконечность» заставляет его найти конец файла и прислать настоящую длительность.
    probe.onloadedmetadata = () => {
      if (isFinite(probe.duration)) finish(probe.duration);
      else probe.currentTime = 1e101;
    };
    probe.ondurationchange = () => {
      if (isFinite(probe.duration) && probe.duration > 0) finish(probe.duration);
    };
    probe.onerror = () => finish(0);
    probe.src = url;
  });
}

/** Неверный пароль: поле очищается для новой попытки (если окно ещё открыто — при 401 сессия уже закрыта). */
function clearPassword(form) {
  const input = form.querySelector("[name=pw]");
  if (!input || !input.isConnected) return;
  input.value = "";
  input.focus();
}

const FORMS = {
  /** Вход или первый шаг регистрации (проверка данных и письмо с кодом). */
  async auth(form, d) {
    S.authMail = d.e.trim();
    if (S.auth == "reg") {
      S.regDraft = { n: d.n, e: d.e };
      const r = await act(() => api("/auth/register", { method: "POST", body: { username: d.n, email: d.e, password: d.p } }));
      if (r) showCodeStep("code", r);
      return;
    }
    const res = await act(() => api("/auth/login", { method: "POST", body: { email: d.e, password: d.p } }), e => {
      // регистрация начата, но код не введён — сразу открываем шаг с кодом
      if (e.status == 409 && e.data && e.data.pending) showCodeStep("code", e.data);
    });
    if (res) await finishAuth(res);
  },

  /** Второй шаг регистрации: код верный — аккаунт создан, пользователь вошёл. */
  async confirm(form, d) {
    const res = await act(() => api("/auth/register/confirm", { method: "POST", body: { email: S.authMail, code: d.c } }));
    if (!res) return;
    S.regDraft = null;
    await finishAuth(res);
  },

  /** Отзыв: при успехе — благодарность вместо формы и пауза перед следующим сообщением. */
  async fb(form, d) {
    const kind = S.fbKind;
    const r = await act(() => api("/feedback", { method: "POST", body: { kind, text: d.t } }));
    if (!r) return;
    try { localStorage.setItem("echo.fbAt", String(Date.now())); } catch { }
    modal(feedbackThanks(kind), "fbm");
  },

  /** Обращение «код не пришёл»: адрес и сценарий берутся из шага ввода кода, пояснение — необязательно. */
  async codehelp(form, d) {
    const purpose = S.helpBack == "reset" ? "reset" : "register";
    const r = await act(() => api("/feedback/code", { method: "POST", body: { email: S.authMail, purpose, text: d.t } }));
    if (!r) return;
    S.auth = "helpdone";
    showAuth();
  },

  async forgot(form, d) {
    S.authMail = d.e.trim();
    const r = await act(() => api("/auth/password/forgot", { method: "POST", body: { email: d.e } }));
    if (r) showCodeStep("reset", r);
  },

  async reset(form, d) {
    const res = await act(() => api("/auth/password/reset", { method: "POST", body: { email: S.authMail, code: d.c, password: d.p } }));
    if (res) await finishAuth(res);
  },

  async set(form, d) {
    // Аватар загружается с компьютера и хранится на сервере (как и обложки плейлистов)
    const file = formFile(form, "a"), fileError = imageFileError(file), body = {};
    if (fileError) return toast(fileError);
    if (d.n && d.n.trim() != S.name) body.username = d.n.trim();
    if (d.p) {
      if (!d.cp) return toast(t("Чтобы сменить пароль, введите текущий"));
      body.password = d.p;
      body.currentPassword = d.cp;
    }
    if (Object.keys(body).length) {
      const r = await act(() => api("/users/me", { method: "PUT", body }));
      if (!r) return;
      // После смены пароля прежние токены недействительны — сервер выдаёт этому устройству новый
      if (r.token) {
        S.token = r.token;
        localStorage.setItem("echo.token", S.token);
      }
      setUser(r.user);
    }
    if (file) {
      toast(t("Загрузка аватара…"));
      const fd = new FormData();
      fd.append("avatar", file);
      const r = await act(() => api("/users/me/avatar", { method: "POST", body: fd }));
      if (!r) return;
      setUser(r.user);
    }
    await loadPlaylists();   // имя владельца в плейлистах
    delete S.people[S.userId];   // «Моя страница» — с новым именем и аватаром
    closeModal();
    render();
    toast(t("Профиль обновлён"));
  },

  async newpl(form, d) {
    const pendingTrack = S.pendAdd;   // трек, ради которого создаётся плейлист (из меню трека)
    const cover = formFile(form, "cv"), coverError = imageFileError(cover);
    if (coverError) return toast(coverError);
    const r = await act(() => api("/playlists", {
      method: "POST",
      body: { title: d.n, description: d.d || "", privacyStatus: d.pv }
    }));
    if (!r) return;
    let p = upsertPlaylist(r);
    // обложка — вторым запросом: плейлист уже создан, даже если загрузка не удастся
    if (cover) p = await uploadPlaylistCover(p, cover) || p;
    closeModal();

    if (!pendingTrack) {
      S.v = ["pl", p.id];
      render();
      return toast(t("Плейлист создан"));
    }
    p.tr.push(pendingTrack);
    await act(() => api(`/playlists/${p.id}/tracks/${pendingTrack}`, { method: "POST" }), () => {
      p.tr = p.tr.filter(x => x != pendingTrack);
    });
    refreshPlaylists();
    toast(t("Плейлист «") + p.n + t("» создан, трек добавлен"));
  },

  async editpl(form, d) {
    const p = playlist(form.dataset.id);
    if (!p) return;
    const cover = formFile(form, "cv"), coverError = imageFileError(cover);
    if (coverError) return toast(coverError);
    const body = { title: d.n, description: d.d || "", privacyStatus: d.pv };
    if (d.rc && !cover) body.coverUrl = "";   // «Убрать»: тогда показывается обложка верхнего трека
    const r = await act(() => api("/playlists/" + p.id, { method: "PUT", body }));
    if (!r) return;
    upsertPlaylist(r);
    if (cover && !(await uploadPlaylistCover(p, cover))) return;
    closeModal();
    refreshPlaylists();
    toast(t("Изменения сохранены"));
  },

  async block(form, d) {
    const body = { reason: d.r };
    if (d.s == "c") {
      if (!d.until) return toast(t("Укажите дату и время окончания блокировки"));
      const until = new Date(d.until);
      if (isNaN(+until) || until <= new Date()) return toast(t("Время окончания должно быть в будущем"));
      body.until = until.toISOString();
    } else body.days = +d.s || null;   // null — до разблокировки
    const r = await act(() => api(`/mod/users/${form.dataset.id}/ban`, { method: "POST", body }));
    if (!r) return;
    replaceUser(form.dataset.id, r);
    closeModal();
    render();
    toast(t("Пользователь заблокирован"));
  },

  hide: (form, d) => playlistModeration(form, d, "hide", t("Плейлист скрыт, владелец получит причину")),
  rjct: (form, d) => playlistModeration(form, d, "appeal/reject", t("Заявка отклонена")),
  appeal: (form, d) => playlistModeration(form, d, "appeal", t("Заявка отправлена модератору")),

  /** Объединение исполнителей (пароль модератора); после него каталог загружается заново. */
  async merge(form, d) {
    const source = catalogArtist(+form.dataset.id), into = +d.into;
    if (!source) return closeModal();
    if (!into) return toast(t("Выберите исполнителя из списка"));
    const r = await act(() => api(`/artists/${source.id}/merge`, { method: "POST", body: { into, password: d.pw } }));
    if (!r) return clearPassword(form);
    closeModal();
    await reloadCatalog();
    if (onView("artist") && S.v[1] == source.id) S.v = ["artist", into];   // страницы прежнего исполнителя больше нет
    render();
    toast(t("Исполнители объединены"));
  },

  /** Удаление своего аккаунта: пароль проверяет сервер; после удаления браузер — снова гость. */
  async delme(form, d) {
    const r = await act(() => api("/users/me", { method: "DELETE", body: { password: d.pw } }));
    if (!r) return clearPassword(form);
    closeModal();
    becomeGuest();
    toast(r.message);
  },

  /** Подтверждение удаления паролем модератора (см. confirmDelete). */
  async pwdel(form, d) {
    const pending = S.pd;
    if (!pending) return;
    const r = await act(() => api(pending.path, { method: "DELETE", body: { password: d.pw } }));
    if (!r) return clearPassword(form);
    S.pd = null;
    closeModal();
    pending.after(r);
  },

  async addAr(form, d) {
    const r = await act(() => api("/artists", { method: "POST", body: { name: d.n, description: d.d || "", avatarUrl: urlField(d.u), socialLinks: d.l || "" } }));
    if (!r) return;
    AR.push(mapArtist(r));
    render();
    toast(t("Исполнитель добавлен"));
    refreshColors();
  },

  async editAr(form, d) {
    const a = AR.find(x => x.id == form.dataset.id);
    if (!a) return;
    if (!d.n.trim()) return toast(t("Имя не может быть пустым"));
    const r = await act(() => api("/artists/" + a.id, {
      method: "PUT",
      body: { name: d.n, description: d.d || "", socialLinks: d.l || "", avatarUrl: urlField(d.u) }
    }));
    if (!r) return;

    const oldName = a.n;
    a.n = r.name;
    a.desc = r.description || "";
    a.links = String(r.socialLinks || "");
    a.img = r.avatarUrl || "";
    a.ml = r.monthlyListeners ?? a.ml;
    a.c = coverPair(a.img, "", "ar" + a.id + a.n);
    // подпись у треков, где стояло прежнее имя, меняется вместе с ним
    if (oldName != a.n) T.forEach(x => { if (x.ar == a.id && x.an == oldName) x.an = a.n; });
    closeModal();
    render();
    ui();
    toast(t("Сохранено"));
    refreshColors();
  },

  async addA(form, d) {
    if (!d.ar) return toast(t("Сначала нужен хотя бы один исполнитель"));
    const url = urlField(d.u);
    // цвет альбома вычисляется по обложке (без неё — по названию) и сохраняется в базе
    const color = await colorForNew(url, "al" + d.t + "|" + Date.now());
    const r = await act(() => api("/albums", { method: "POST", body: { title: d.t, artistID: +d.ar, releaseDate: d.dt, coverUrl: url, color } }));
    if (!r) return;
    AL.push(mapAlbum(r));
    render();
    toast(t("Альбом создан"));
  },

  async editA(form, d) {
    const a = AL.find(x => x.id == form.dataset.id);
    if (!a) return;
    if (!d.t.trim()) return toast(t("Название не может быть пустым"));
    if (!d.ar) return toast(t("Выберите исполнителя"));
    const url = urlField(d.u);
    // обложка сменилась — цвет альбома подбирается заново
    const color = url && url != a.img ? await colorForNew(url, "al" + a.id + d.t + Date.now()) : "";
    const body = { title: d.t, artistID: +d.ar, releaseDate: d.dt || "", coverUrl: url, customColor: d.cc || "" };
    if (color) body.color = color;
    const r = await act(() => api("/albums/" + a.id, { method: "PUT", body }));
    if (!r) return;
    Object.assign(a, mapAlbum(r));
    // альбом мог перейти к другому исполнителю: теперь он основной у треков и среди приглашённых не нужен
    T.forEach(x => {
      if (x.al != a.id) return;
      x.ar = a.ar;
      x.ft = featsOf(x).filter(f => f.id != a.ar);
    });
    closeModal();
    render();
    ui();
    toast(t("Сохранено"));
  },

  /** Аудио треков хранится только в облаке: в форму вставляется ссылка, файлы на сервер не загружаются. */
  async addT(form, d) {
    const url = urlField(d.u);
    if (!url) return toast(t("Вставьте ссылку на аудио в облаке"));
    if (!d.ar) return toast(t("Выберите исполнителя"));
    if (!d.al) return toast(t("Выберите альбом"));
    const duration = await probeDuration(url);
    const r = await act(() => api("/tracks", {
      method: "POST",
      body: { title: d.t, albumID: +d.al, artistName: artist(+d.ar).n, feats: featNames(d.ft), genre: d.g, audioUrl: url, duration: Math.round(duration) }
    }));
    if (!r) return;
    T.push(mapTrack(r));
    await reloadArtists();   // новые имена в «При участии» стали исполнителями
    render();
    toast(t("Трек добавлен в базу"));
  },

  async editT(form, d) {
    const x = track(form.dataset.id);
    if (!x) return;
    if (!d.t.trim()) return toast(t("Название не может быть пустым"));
    if (!d.al) return toast(t("Выберите альбом"));
    const body = {
      title: d.t,
      artistName: d.an || "",
      feats: featNames(d.ft),
      albumID: +d.al,
      genre: d.g || "",
      author: d.au || "",
      label: d.lb || "",
      phonogramSource: d.ps || "",
      audioUrl: urlField(d.u)
    };
    if (!body.audioUrl) return toast(t("Вставьте ссылку на аудио в облаке"));
    // новая ссылка — новая длительность
    if (body.audioUrl != x.url) {
      const duration = await probeDuration(body.audioUrl);
      if (duration) body.duration = Math.round(duration);
    }
    const r = await act(() => api("/tracks/" + x.id, { method: "PUT", body }));
    if (!r) return;
    Object.assign(x, mapTrack(r));
    await reloadArtists();   // новые приглашённые стали исполнителями, убранные — могли уйти из каталога
    closeModal();
    render();
    ui();
    toast(t("Сохранено"));
  }
};

/** Скрытие плейлиста, отказ по заявке и сама заявка: POST с причиной, в ответ — обновлённый плейлист. */
async function playlistModeration(form, d, action, message) {
  const r = await act(() => api(`/playlists/${form.dataset.id}/${action}`, { method: "POST", body: { reason: d.r } }));
  if (!r) return;
  upsertPlaylist(r);
  closeModal();
  render();
  toast(message);
}

document.addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target, handler = FORMS[form.dataset.f];
  if (!handler || form.dataset.busy) return;   // повторная отправка, пока идёт запрос, игнорируется
  form.dataset.busy = "1";
  const submit = form.querySelector("button:not([type=button])"), label = submit && submit.textContent;
  if (submit) {
    submit.disabled = true;
    if (submit.dataset.wait) submit.textContent = submit.dataset.wait;   // долгие запросы (письмо) — подпись «ждём»
  }
  try {
    await handler(form, Object.fromEntries(new FormData(form)));
  } finally {
    delete form.dataset.busy;
    if (submit) {
      submit.disabled = false;
      submit.textContent = label;
    }
  }
});

document.addEventListener("change", e => {
  const el = e.target;
  if (!el.matches) return;
  // срок блокировки «Своё время…» открывает поле даты
  if (el.matches("[data-f=block] select[name=s]")) {
    el.closest("form").querySelector(".cu").hidden = el.value != "c";
    return;
  }
  // выбран исполнитель — в зависимых списках подставляется его первый альбом
  if (el.matches(".cb input[type=hidden]")) {
    el.closest("form").querySelectorAll(`.cb[data-dep="${el.name}"]`).forEach(cb => {
      const first = comboItems(cb.dataset.src, +el.value || 0)[0];
      if (first) comboPick(cb, first.v, first.t);
      else {
        comboValue(cb).value = "";
        comboInput(cb).value = "";
      }
    });
  }
});

document.addEventListener("focusin", e => {
  const el = e.target;
  if (!el.classList || !el.classList.contains("cbi")) return;
  el.select();
  comboShow(el.closest(".cb"), "");
});

document.addEventListener("focusout", e => {
  const el = e.target;
  // подсказки «При участии» закрываются, когда фокус ушёл из поля (щелчок по подсказке его не уводит)
  if (el.matches && el.matches(".fti input")) {
    setTimeout(() => { if (document.activeElement !== el) el.parentElement.querySelector(".cbl").hidden = true; }, 120);
    return;
  }
  if (!el.classList || !el.classList.contains("cbi")) return;
  const cb = el.closest(".cb");
  // фокус мог уйти на кнопку внутри списка — проверяем после того, как он переместится
  setTimeout(() => { if (!cb.contains(document.activeElement)) comboSettle(cb); }, 120);
});

// Выбор пункта по mousedown: иначе поле потеряет фокус раньше щелчка и список закроется
document.addEventListener("mousedown", e => {
  const item = e.target.closest && e.target.closest(".cbl button");
  if (!item) return;
  e.preventDefault();
  const feat = item.closest(".fti");
  if (feat) featPick(feat.querySelector("input"), item.dataset.v);
  else comboPick(item.closest(".cb"), item.dataset.v, item.dataset.t);
});


/* ==========================================================================
   События страницы
   ========================================================================== */

/** Доля ширины элемента, на которую пришёлся щелчок (не больше max). */
function clickRatio(e, el, max) {
  const r = el.getBoundingClientRect();
  return clamp((e.clientX - r.left) / r.width, 0, max);
}

document.addEventListener("click", e => {
  const el = e.target;
  // щелчок мимо меню и выпадающего профиля закрывает их; на телефоне это нижние листы —
  // нажатие на затемнение вокруг (сам #menu или #dr, а не пункт) тоже закрывает
  if (!el.closest("#menu,[data-menu],[data-a=plm],[data-a=alm],[data-a=arm]") || el.id == "menu") $("#menu").hidden = true;
  if ((!el.closest(".acc") || el.id == "dr") && $("#dr")) $("#dr").hidden = true;
  if (el.closest("#lb")) return zoomOut();
  if (el.id == "bd") return closeModal();   // щелчок по затемнению вокруг окна

  // значок громкости выключает и возвращает звук
  if (el.closest(".vi")) {
    if (S.vol > 0) {
      S.pv = S.vol;
      setVolume(0);
    } else setVolume(S.pv || .7);
    const active = document.activeElement;
    if (active && active.blur) active.blur();
    return;
  }

  // перемотка щелчком по полосе прогресса (до конца трека не даём — сразу сработал бы переход к следующему)
  if (el.closest("#trk")) return seekTo(clickRatio(e, $("#trk"), 1));
  const progress = el.closest(".pt");
  if (progress) return seekTo(clickRatio(e, progress, .98));

  const likeBtn = el.closest("[data-like]");
  if (likeBtn) return toggleTrackLike(+likeBtn.dataset.like);

  const menuBtn = el.closest("[data-menu]");
  if (menuBtn) {
    const id = menuBtn.dataset.menu == "cur" ? S.cur : menuBtn.dataset.menu;   // "cur" — кнопка плеера: играющий трек
    if (id) menuAt(menuBtn.getBoundingClientRect(), trackMenu(id));
    return;
  }

  const actionEl = el.closest("[data-a]");
  if (actionEl) {
    if (actionEl.closest("#menu")) $("#menu").hidden = true;
    if (actionEl.closest("#dr") && $("#dr")) $("#dr").hidden = true;
    if (actionEl.tagName == "A") e.preventDefault();
    const action = A[actionEl.dataset.a];
    // вкладка: подложка вылетает сразу, а новый экран строится кадром позже — полёт уже идёт сам
    // и не замирает, пока строится тяжёлая вкладка
    if (action && tabPreflight(actionEl)) {
      const id = actionEl.dataset.id;
      requestAnimationFrame(() => setTimeout(() => action(actionEl, id)));
      return;
    }
    if (action) return action(actionEl, actionEl.dataset.id);
  }

  // строка трека: название ведёт к альбому, остальное — включает трек (имена исполнителей — ссылки, см. выше)
  const row = el.closest(".tr");
  if (!row) return;
  const id = +row.dataset.play, x = track(id);
  if (x && el.closest(".nm b") && !(S.v[0] == "album" && S.v[1] == x.al)) return A.gotr(null, id);   // на странице своего альбома название просто включает трек
  if (id == S.cur && (S.play || S.pos > 0) && canPlay(x)) return toggle();
  const queue = ((row.closest("ul") || { dataset: {} }).dataset.ids || "").split(",").map(Number).filter(Boolean);
  play(id, queue);
});

document.addEventListener("keydown", e => {
  if (comboKeydown(e) || featKeydown(e)) return;
  const el = e.target, tag = el.tagName || "", onArm = !!(el.classList && el.classList.contains("arm"));

  if (e.key == "Escape") {
    if ($("#lb")) return zoomOut();
    const menu = $("#menu");
    if (!menu.hidden) return void (menu.hidden = true);   // сначала закрывается открытое меню «⋯», потом окно
    closeModal();
    if (fsOn()) A.fsx();
  }
  // Enter на карточке или строке трека — как щелчок (у кнопок внутри своё поведение)
  if (e.key == "Enter") {
    const target = el.closest && el.closest(".tr,.card,[data-a=zoom]");
    if (target && !el.closest("button,a")) target.click();
  }
  // на игле ←/→ и Enter управляют ею самой (armKeydown), остальные клавиши — общие
  if (!(onArm && armKeydown(e))) hotkey(e);
  if (fsOn()) fsShowControls();
});

document.addEventListener("input", e => {
  const el = e.target;
  if (el.id == "sq") {
    // поиск обновляет только результаты, поле ввода не перерисовывается
    S.v = ["search", el.value];
    saveView();
    histNote();
    $("#sres").innerHTML = searchBody(el.value);
    stagger();
    foldInit();
    ui();
  }
  if (el.matches && el.matches("[data-vol]")) setVolume(el.value / 100);
  if (el.dataset && el.dataset.ms) {
    S.mq[el.dataset.ms] = el.value;
    const results = $("#mres");
    if (results) filterModList(results, el.dataset.ms);
  }
  if (el.matches && el.matches(".cbi")) {
    const cb = el.closest(".cb");
    if (cb.dataset.free) comboValue(cb).value = el.value.trim();   // свободный ввод — значение сразу
    comboShow(cb, el.value);
  }
  if (el.matches && el.matches(".fti input")) featSuggest(el);
  if (el.matches && el.matches("[data-clr]")) setAlbumColor(el.closest(".clr"), true);
  if (el.matches && el.matches(".otp")) {
    // в поле кода — только цифры; при регистрации полный код отправляется сам
    const digits = el.value.replace(/\D/g, "").slice(0, 6);
    if (digits != el.value) el.value = digits;
    if (digits.length == 6 && el.form.dataset.f == "confirm") el.form.requestSubmit();
  }
  if (el.matches && el.matches("form[data-f=set] input[name=p]")) {
    const reveal = el.form.querySelector(".rv"), on = !!el.value;
    reveal.classList.toggle("on", on);
    reveal.inert = !on;   // свёрнутое поле не должно получать фокус по Tab
  }
  if (el.matches && el.matches("textarea[name=r],textarea[name=t]")) {
    const counter = el.parentNode.querySelector("[data-cnt]");
    if (counter) counter.textContent = el.value.length + " / " + el.maxLength;
  }
});

/*
 * Перетаскивание строк (очередь, свой плейлист). Строка «берётся» и едет за
 * курсором, остальные плавно расступаются. Список помечен data-sort (что
 * сортируем), строки — data-sort-i (позиция). Тянуть можно за любое место
 * строки, кроме кнопок; короткий щелчок остаётся щелчком.
 * На сенсорном экране обычное движение пальца — прокрутка, поэтому строку
 * берут долгим нажатием (SORT_HOLD мс без движения), как в мобильных приложениях.
 */
const SORT = { s: null, touch: null, justDropped: false, hold: 0 };
const SORT_EDGE = 70;   // у края окна список прокручивается сам
const SORT_HOLD = 380;

document.addEventListener("pointerdown", e => {
  if (e.button !== 0) return;
  const row = e.target.closest && e.target.closest("[data-sort] > [data-sort-i]");
  if (!row || e.target.closest("button,a,input")) return;
  const s = { row, list: row.parentElement, from: +row.dataset.sortI, x: e.clientX, y: e.clientY, cy: e.clientY, scroll: scrollY, dragging: false };
  if (e.pointerType != "touch") {
    SORT.s = s;
    return;
  }
  clearTimeout(SORT.hold);
  SORT.touch = s;
  SORT.hold = setTimeout(() => {
    if (SORT.touch !== s) return;
    SORT.touch = null;
    SORT.s = s;
    sortStart(s);
    if (navigator.vibrate) navigator.vibrate(12);   // лёгкий отклик: строка «взята»
    requestAnimationFrame(sortAutoScroll);
  }, SORT_HOLD);
});

// Палец сдвинулся до срабатывания долгого нажатия — это прокрутка, а не перетаскивание
document.addEventListener("pointermove", e => {
  const t = SORT.touch;
  if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8) {
    clearTimeout(SORT.hold);
    SORT.touch = null;
  }
});
const cancelHold = () => { clearTimeout(SORT.hold); SORT.touch = null; };
document.addEventListener("pointerup", cancelHold);
document.addEventListener("pointercancel", cancelHold);
// пока строку тащат пальцем, страница не прокручивается (listener не пассивный — иначе preventDefault не сработает)
document.addEventListener("touchmove", e => { if (SORT.s && SORT.s.dragging) e.preventDefault(); }, { passive: false });
// долгое нажатие на строке не должно открывать системное меню (копировать, выделить)
document.addEventListener("contextmenu", e => { if (SORT.touch || (SORT.s && SORT.s.dragging)) e.preventDefault(); });

function sortStart(s) {
  s.dragging = true;
  s.rows = [...s.list.children].filter(el => el.dataset.sortI != null);
  const tops = s.rows.map(el => el.getBoundingClientRect().top + scrollY);
  s.mids = s.rows.map((el, i) => tops[i] + el.offsetHeight / 2);
  s.top = tops[s.from];
  s.h = s.row.offsetHeight;
  // шаг между соседними строками (высота + промежуток)
  s.stepPx = s.rows.length > 1 ? (s.from + 1 < s.rows.length ? tops[s.from + 1] - tops[s.from] : tops[s.from] - tops[s.from - 1]) : s.h;
  s.to = s.from;
  document.body.classList.add("sorting");
  s.row.classList.add("lift");
  s.rows.forEach(el => { if (el !== s.row) el.classList.add("shift"); });
}

function sortUpdate(s) {
  const dy = s.cy - s.y + (scrollY - s.scroll);
  s.row.style.transform = `translateY(${dy}px)`;
  const center = s.top + s.h / 2 + dy;
  let to = s.from;
  for (let i = s.from + 1; i < s.rows.length; i++) if (center > s.mids[i]) to = i;
  for (let i = s.from - 1; i >= 0; i--) if (center < s.mids[i]) to = i;
  s.to = to;
  s.rows.forEach((el, i) => {
    if (el === s.row) return;
    const shift = to > s.from && i > s.from && i <= to ? -s.stepPx : to < s.from && i >= to && i < s.from ? s.stepPx : 0;
    el.style.transform = shift ? `translateY(${shift}px)` : "";
  });
}

/** Пока курсор у края окна — прокручиваем, чтобы строку можно было унести за пределы экрана. */
function sortAutoScroll() {
  const s = SORT.s;
  if (!s || !s.dragging) return;
  const dir = s.cy < SORT_EDGE ? -1 : s.cy > innerHeight - SORT_EDGE ? 1 : 0;
  if (dir) {
    scrollBy(0, dir * 12);
    sortUpdate(s);
  }
  requestAnimationFrame(sortAutoScroll);
}

document.addEventListener("pointermove", e => {
  const s = SORT.s;
  if (!s) return;
  s.cy = e.clientY;
  if (!s.dragging) {
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
    sortStart(s);
    requestAnimationFrame(sortAutoScroll);
  }
  e.preventDefault();
  sortUpdate(s);
});

function sortEnd(commit) {
  const s = SORT.s;
  SORT.s = null;
  if (!s || !s.dragging) return;
  document.body.classList.remove("sorting");
  s.rows.forEach(el => {
    el.classList.remove("lift", "shift");
    el.style.transition = "none";   // строки встают на места мгновенно — список сразу переставится
    el.style.transform = "";
  });
  requestAnimationFrame(() => s.rows.forEach(el => { el.style.transition = ""; }));
  if (!commit) return;
  SORT.justDropped = true;   // отпускание кнопки мыши не должно сработать как щелчок по строке
  setTimeout(() => { SORT.justDropped = false; }, 0);
  if (s.to != s.from) SORT_HANDLERS[s.list.dataset.sort](s.from, s.to);
  else refreshQueueView();   // пока тянули, мог смениться трек — догоняем
}

document.addEventListener("pointerup", () => sortEnd(true));
document.addEventListener("pointercancel", () => sortEnd(false));
document.addEventListener("click", e => {
  if (!SORT.justDropped) return;
  e.stopPropagation();
  e.preventDefault();
}, true);

/** Что делать после перетаскивания — по значению data-sort списка. */
const SORT_HANDLERS = {
  queue: moveInQueue,
  async pl(from, to) {
    const p = playlist(S.v[1]);
    if (!p) return;
    const [moved] = p.tr.splice(from, 1);
    p.tr.splice(to, 0, moved);
    render();
    toast(t("Порядок изменён"));
    await savePlaylistTracks(p);
  },
  /** Порядок треков альбома (модератор): сразу на экране, затем на сервере; не вышло — порядок с сервера. */
  async al(from, to) {
    const id = +S.v[1], ids = tracksOf("al", id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    ids.forEach((trackId, i) => { track(trackId).pos = i + 1; });
    render();
    const r = await act(() => api(`/albums/${id}/tracks/order`, { method: "PUT", body: { trackIds: ids } }), reloadTracks);
    if (r) toast(r.message);
  }
};

// Блик под курсором: на плитках (--mx/--my) и на обложке карточки (--gx/--gy). Сами элементы не наклоняются.
document.addEventListener("pointermove", e => {
  const el = e.target;
  if (!el.closest) return;
  const tile = el.closest(".gt,.bn");
  if (tile) {
    const r = tile.getBoundingClientRect();
    tile.style.setProperty("--mx", e.clientX - r.left + "px");
    tile.style.setProperty("--my", e.clientY - r.top + "px");
  }
  const c = el.closest(".card");
  if (c) {
    const r = c.getBoundingClientRect();
    c.style.setProperty("--gx", ((e.clientX - r.left) / r.width * 100).toFixed(0) + "%");
    c.style.setProperty("--gy", ((e.clientY - r.top) / r.height * 100).toFixed(0) + "%");
  }
});

addEventListener("resize", () => {
  moveIndicator();
  foldInit();
  if (fsOn()) fitFsTitle();
});

if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (fsOn()) fitFsTitle(); });

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  // вернулись на вкладку: счётчики, сообщения модератора и подборки могли устареть
  refreshStats();
  checkNotices();
  loadRecs().then(changed => { if (changed && onView("home", "hour")) rerender(); });
  scheduleRecs();
});

// Большая пластинка на экране — нижний плеер прячется
if ("IntersectionObserver" in window) {
  new IntersectionObserver(entries => document.body.classList.toggle("stage-on", entries[0].isIntersecting), { threshold: .3 }).observe($("#np"));
}


/* ==========================================================================
   Громкость
   ========================================================================== */

function volumeUi() {
  $$(".vi").forEach(svg => paintVolumeIcon(svg, S.vol));
  $$("[data-vol]").forEach(input => { input.value = String(Math.round(S.vol * 100)); });
}

function setVolume(v) {
  S.vol = clamp(v, 0, 1);
  audio.volume = S.vol;
  try { localStorage.setItem("echo.vol", String(S.vol)); } catch { }
  volumeUi();
}

// Ползунок не держит фокус: иначе стрелки и пробел крутили бы громкость, а не управляли плеером
document.addEventListener("pointerup", () => {
  const active = document.activeElement;
  if (active && active.matches && active.matches("[data-vol]")) active.blur();
});


/* ==========================================================================
   Очередь — отдельная вкладка на всю ширину сайта
   Слева — плеер (обложка, трек, исполнитель; управление появляется при
   наведении), справа — вся очередь. Прозвучавшие треки остаются в ней,
   играющий выделен. Строки можно перетаскивать, убирать и включать.
   ========================================================================== */

/** Добавляет в очередь трек (value — его id), альбом ("al" + id) или плейлист ("pl" + id). */
function enqueueValue(value, mode) {
  value = String(value);
  if (value.startsWith("ar")) {
    const a = artist(+value.slice(2));
    return a.id && enqueue(tracksOf("ar", a.id), mode, a.n);
  }
  if (value.startsWith("al")) {
    const a = album(+value.slice(2));
    return enqueue(tracksOf("al", a.id), mode, a.n);
  }
  if (value.startsWith("pl")) {
    const p = playlist(+value.slice(2));
    return p && enqueue(p.tr, mode, p.n);
  }
  enqueue([+value], mode);
}

/** Кнопка очереди: открывает вкладку, повторное нажатие возвращает на прежний экран. */
function toggleQueue() {
  if (onView("queue")) {
    // сначала вкладка плавно разъезжается (плеер влево, очередь вправо), потом — прежний экран
    const page = $("#mn .qpage");
    if (!page || page.classList.contains("leave")) return;
    page.classList.add("leave");
    setTimeout(() => {
      if (!onView("queue")) return;
      S.v = S.qBack && isViewValid(S.qBack) ? S.qBack : ["home"];
      render();
    }, 200);
    return;
  }
  if (!track(S.cur)) return toast(t("Сначала включите какой-нибудь трек"));
  leaveFs();   // из плеера на весь экран — сразу во вкладку очереди
  S.qBack = S.v;
  go("queue");
  requestAnimationFrame(() => {
    const row = $("#qlist .qr.on");
    if (row) row.scrollIntoView({ block: "center", behavior: "instant" });
  });
}

/** Плеер слева: обложка, трек и исполнитель; управление выезжает из-под подписей, как во весь экран. */
function queuePlayer() {
  const x = track(S.cur);
  if (!x) return "";
  return `<div class="qcv${trackCover(x) ? " im" : ""}" data-a="goalcur" title="${t("Открыть альбом")}"${styleAttr(coverStyle(trackPair(x.id), trackCover(x)))}></div>` +
    `<div class="fsi qinfo"><div class="bt lnk" id="qt" data-a="gocur"><span>${esc(x.t)}</span></div>` +
    `<div class="art2 lnk" id="qa" data-a="goarcur"><span>${artistLinks(x)}</span></div>` +
    `<div class="fsctl"><div class="fsin"><div class="fsmv">${progressBar("qp", "qf", "qd", x.d)}${playerControls(x, "queue")}</div></div></div></div>`;
}

/** Смена трека во вкладке очереди: подписи и обложка меняются с анимацией, без перерисовки плеера. */
function updateQueuePlayer() {
  const side = $("#qside"), x = track(S.cur);
  if (!side || !x || side.dataset.cur == S.cur) return;
  side.dataset.cur = S.cur;
  const cover = side.querySelector(".qcv");
  cover.setAttribute("style", coverStyle(trackPair(x.id), trackCover(x)));
  cover.classList.toggle("im", !!trackCover(x));
  restartAnimation(cover, "swap");
  [["#qt", esc(x.t)], ["#qa", artistLinks(x)]].forEach(([sel, html]) => {
    const el = $(sel);
    el.firstElementChild.innerHTML = html;
    const wasA = el.classList.contains("cA");   // чередование классов перезапускает анимацию появления
    el.classList.remove("cA", "cB");
    el.classList.add(wasA ? "cB" : "cA");
  });
  side.querySelectorAll("[data-like]").forEach(b => { b.dataset.like = x.id; });
}

/** Строка очереди; позицию, номер и подсветку расставляет syncQueueRow. */
function queueRow(id) {
  const x = track(id);
  if (!x) return "";
  return `<li class="qr" data-id="${id}" data-a="qplay">` +
    `<span class="num"><em></em><span class="eq"><s></s><s></s><s></s></span></span>${trackThumb(id)}` +
    `<span class="nm"><b>${esc(x.t)}</b><small>${esc(artistLine(x))}</small></span><span class="tm">${fmtTime(x.d)}</span>` +
    `<button class="ic qx" data-a="qrm" aria-label="${t("Убрать из очереди")}" title="${t("Убрать из очереди")}">${icon("x")}</button></li>`;
}

function syncQueueRow(li, i) {
  li.dataset.sortI = li.dataset.qi = i;
  li.querySelector(".num em").textContent = i + 1;
  li.classList.toggle("on", i == QUEUE.pos);
  li.classList.toggle("past", i < QUEUE.pos);
}

/**
 * Приводит список на экране к QUEUE.list без перерисовки: существующие строки
 * переставляются (обложки не перезагружаются), новые появляются с анимацией, лишние убираются.
 */
function syncQueueList() {
  const ul = $("#qlist");
  if (!ul) return;
  const first = !ul.children.length;   // первое заполнение — строки появляются каскадом
  const pool = new Map();
  [...ul.children].forEach(li => {
    const id = +li.dataset.id;
    if (!pool.has(id)) pool.set(id, []);
    pool.get(id).push(li);
  });
  const fresh = [];
  QUEUE.list.forEach((id, i) => {
    let li = (pool.get(id) || []).shift();
    if (!li) {
      const tmp = document.createElement("template");
      tmp.innerHTML = queueRow(id);
      li = tmp.content.firstElementChild;
      if (!li) return;
      li.style.setProperty("--k", first ? String(Math.min(i, 14)) : "0");
      li.classList.add("qin");
      li.addEventListener("animationend", () => li.classList.remove("qin"), { once: true });
    }
    fresh.push(li);
    syncQueueRow(li, i);
  });
  // сначала убираем лишние строки, потом переставляем только те, что стоят не на своём месте
  pool.forEach(rest => rest.forEach(li => li.remove()));
  fresh.forEach((li, i) => {
    if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
  });
}

/** Подпись очереди обычным текстом (в разметку — через esc). */
function queueSummary() {
  const seconds = QUEUE.list.reduce((sum, id) => sum + ((track(id) || {}).d || 0), 0);   // общая длительность очереди
  const wave = streamActive() ? " · " + (AUTO.radio ? t("Радио «{name}»", { name: radioName(AUTO.radio) }) : t("волна похожих треков")) : "";
  return `${nTracks(QUEUE.list.length)} · ${fmtLong(seconds)}${S.sh ? t(" · перемешано") : ""}${wave}`;
}

function queuePage() {
  ensureQueue();
  return `<div class="v qpage"><div class="qside" id="qside" data-cur="${S.cur}">${queuePlayer()}</div>` +
    `<section class="qmain"><div class="qhead"><div><h1>${t("Очередь")}</h1><small id="qsum">${esc(queueSummary())}</small></div>` +
    `<button class="btn g" data-a="qclr" id="qclr"${QUEUE.pos < QUEUE.list.length - 1 ? "" : " hidden"}>${t("Очистить")}</button>` +
    `<button class="ic qclose" data-a="queue" aria-label="${t("Закрыть очередь")}" title="${t("Закрыть очередь")}">${icon("x")}</button></div>` +
    `<ul class="qlist" id="qlist" data-sort="queue"></ul><div class="qauto" id="qauto">${autoSection()}</div></section>` +
    `<i class="qend" aria-hidden="true"></i></div>`;   // метка конца колонки — по ней считается упор плеера (qland)
}

/** Блок под очередью: что будет, когда она кончится, переключатель автопродолжения и ближайшие треки продолжения. */
function autoSection() {
  if (streamActive()) return "";   // волна: следующий трек уже в очереди, подсказки и переключатель не нужны
  const radio = AUTO.radio;
  const title = radio ? t("Радио «{name}»", { name: radioName(radio) }) : t("Дальше — похожие треки");
  const hint = !AUTO.on ? t("Выключено: когда очередь закончится, музыка остановится")
    : S.rp ? t("Включён повтор — очередь играет по кругу")
    : radio ? t("Радио не кончается: дальше — похожее на начало")
    : t("Когда очередь закончится, музыка продолжится похожими треками");
  const next = autoActive() && AUTO.key == autoKey() ? AUTO.next.slice(0, AUTO_PREVIEW) : [];
  return `<div class="qah"><div><b>${esc(title)}</b><small>${hint}</small></div>` +
    `<button class="tgl${AUTO.on ? " on" : ""}" role="switch" aria-checked="${AUTO.on}" data-a="autoplay" ` +
    `aria-label="${t("Автопродолжение")}" title="${t("Автопродолжение")}"><i></i></button></div>` +
    (next.length ? `<ul class="qlist qnext">${next.map(autoRow).join("")}</ul>` : "");
}

/** Строка продолжения; номер — место, которое трек займёт в очереди. */
function autoRow(id, i) {
  const x = track(id);
  if (!x) return "";
  return `<li class="qr nx" data-a="qauto" data-id="${i}">` +
    `<span class="num"><em>${QUEUE.list.length + i + 1}</em></span>${trackThumb(id)}` +
    `<span class="nm"><b>${esc(x.t)}</b><small>${esc(artistLine(x))}</small></span><span class="tm">${fmtTime(x.d)}</span></li>`;
}

/** Перерисовывает блок под очередью, если вкладка открыта. */
function refreshAutoView() {
  const box = $("#qauto");
  if (box) box.innerHTML = autoSection();
}

/* ===== Очередь: мягкий упор плеера =====
   Плеер слева «прилипает» при прокрутке (position: sticky) и в конце упирается в низ колонки. Чтобы он
   не вставал как вкопанный, в момент упора он ещё чуть проезжает по инерции и плавно возвращается.
   Это делает браузер: анимация qland в стилях привязана к прокрутке (animation-timeline) и идёт
   на том же потоке, что и сама прокрутка, — поэтому без рывков и запаздывания на кадр, как было
   с анимацией из скрипта. Скрипт лишь сообщает стилям, где на шкале прокрутки упор (--qs) и сколько
   прокрутки после него есть до конца страницы (--qz): мягкий заход должен успеть закончиться,
   иначе внизу страницы плеер так и остался бы чуть ниже своего места. */

const QSIDE = { watch: null };
const QLAND_ZONE = 260;   // сколько прокрутки после упора длится мягкий заход, px

/** Пересчитывает точку упора и длину захода (высота плеера, длина очереди, размер окна). */
function measureQueueSide() {
  const page = $("#mn .qpage"), side = page && page.querySelector(".qside");
  if (!side) return;
  const top = parseFloat(getComputedStyle(side).top) || 0, h = side.offsetHeight;
  // в какой точке прокрутки низ колонки дойдёт до низа прилипшего плеера и сколько прокрутки после неё осталось
  const hitAt = scrollY + page.getBoundingClientRect().bottom - top - h;
  const room = document.documentElement.scrollHeight - innerHeight - hitAt;
  const zone = Math.min(QLAND_ZONE, room);
  side.style.setProperty("--qs", innerHeight - top - h + "px");   // на шкале метки .qend: от входа в окно до упора
  side.style.setProperty("--qz", Math.max(0, zone) + "px");
  side.classList.toggle("qland", zone >= 80);   // меньше — заходу негде развернуться, обычный упор
}

/** Следит за плеером очереди и самой колонкой: их размеры меняют точку упора. */
function watchQueueSide() {
  if (QSIDE.watch) QSIDE.watch.disconnect();
  QSIDE.watch = null;
  const page = $("#mn .qpage");
  if (!page || typeof ResizeObserver != "function") return;
  QSIDE.watch = new ResizeObserver(measureQueueSide);
  QSIDE.watch.observe(page);
  QSIDE.watch.observe(page.querySelector(".qside"));
}

addEventListener("resize", () => { if (onView("queue")) measureQueueSide(); }, { passive: true });

/** Обновляет вкладку очереди после правок и смены трека — точечно, без перерисовки (и не во время перетаскивания). */
function refreshQueueView() {
  if (!onView("queue") || !S.ready || (SORT.s && SORT.s.dragging)) return;
  syncQueueList();
  updateQueuePlayer();
  const sum = $("#qsum"), clear = $("#qclr");
  if (sum) sum.textContent = queueSummary();
  if (clear) clear.hidden = QUEUE.pos >= QUEUE.list.length - 1;
  refreshAutoView();   // номера продолжения зависят от длины очереди
}


/* ==========================================================================
   Горячие клавиши
   Клавиши сравниваются по e.code — физической клавише, — поэтому работают
   в любой раскладке. HOTKEYS — и обработка, и список для окна «Горячие клавиши».
   ========================================================================== */

const SEEK_STEP = 5;       // перемотка, с
const VOLUME_STEP = .05;   // шаг громкости — 5%
let volumeBeforeMute = .7;

function toggleMute() {
  if (S.vol > 0) {
    volumeBeforeMute = S.vol;
    setVolume(0);
  } else setVolume(volumeBeforeMute || .7);
  toast(S.vol ? t("Звук включён") : t("Звук выключен"), "vol");
}

function nudgeVolume(delta) {
  setVolume(Math.round((S.vol + delta) / VOLUME_STEP) * VOLUME_STEP);   // ровные шаги, без накопления погрешности
  toast(`${t("Громкость")} ${Math.round(S.vol * 100)}%`, "vol");
}

function nudgePosition(sec) {
  if (!canPlay(track(S.cur))) return;
  seek(S.pos + sec);
  toast(t(sec > 0 ? "Вперёд на {n} с" : "Назад на {n} с", { n: Math.abs(sec) }), "seek");
}

/** codes — физические клавиши, keys — подписи на клавишах, title — что делает (ключ для t(), {n} — шаг перемотки). */
/** Группы в окне «Горячие клавиши» — в этом порядке (тексты — ключи для t()). */
const HOTKEY_GROUPS = ["Воспроизведение", "Громкость", "Режимы и лайк", "Экраны"];

const HOTKEYS = [
  { group: "Воспроизведение", codes: ["Space", "KeyK"], keys: ["Пробел", "K"], title: "Включить музыку / поставить на паузу", run: () => toggle() },
  { group: "Воспроизведение", codes: ["KeyN"], keys: ["N"], title: "Следующий трек", run: () => step(1) },
  { group: "Воспроизведение", codes: ["KeyP"], keys: ["P"], title: "Предыдущий трек", run: () => step(-1) },
  { group: "Воспроизведение", codes: ["ArrowRight", "KeyL"], keys: ["→", "L"], title: "Перемотать вперёд на {n} с", run: () => nudgePosition(SEEK_STEP) },
  { group: "Воспроизведение", codes: ["ArrowLeft", "KeyJ"], keys: ["←", "J"], title: "Перемотать назад на {n} с", run: () => nudgePosition(-SEEK_STEP) },
  { group: "Громкость", codes: ["ArrowUp"], keys: ["↑"], title: "Увеличить громкость", run: () => nudgeVolume(VOLUME_STEP) },
  { group: "Громкость", codes: ["ArrowDown"], keys: ["↓"], title: "Уменьшить громкость", run: () => nudgeVolume(-VOLUME_STEP) },
  { group: "Громкость", codes: ["KeyM"], keys: ["M"], title: "Выключить / включить звук", run: toggleMute },
  { group: "Режимы и лайк", codes: ["KeyS"], keys: ["S"], title: "Включить / выключить перемешивание", run: () => A.shuf() },
  { group: "Режимы и лайк", codes: ["KeyR"], keys: ["R"], title: "Переключить режим повтора", run: () => A.rpt() },
  { group: "Режимы и лайк", codes: ["KeyF"], keys: ["F"], title: "Лайк", run: () => { if (track(S.cur)) toggleTrackLike(S.cur); } },
  { group: "Экраны", codes: ["KeyW"], keys: ["W"], title: "Открыть / закрыть плеер на весь экран", run: () => fsOn() ? A.fsx() : A.fs() },
  { group: "Экраны", codes: ["KeyQ"], keys: ["Q"], title: "Открыть / закрыть очередь", run: () => toggleQueue() }
];

/**
 * Обрабатывает горячую клавишу; true — если она сработала. Не мешает вводу текста,
 * сочетаниям с Ctrl/Alt/⌘/Shift и открытым окнам; пробел на кнопке нажимает кнопку.
 */
function hotkey(e) {
  const el = e.target, tag = el.tagName || "";
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  if (/INPUT|TEXTAREA|SELECT/.test(tag) || el.isContentEditable) return false;
  if (!$("#bd").hidden || $("#lb")) return false;
  if (e.code == "Space" && tag == "BUTTON") return false;

  const item = HOTKEYS.find(h => h.codes.includes(e.code));
  if (!item) return false;
  e.preventDefault();   // стрелки и пробел не прокручивают страницу
  // при зажатой клавише повторяются только перемотка и громкость
  if (!e.repeat || e.code.startsWith("Arrow") || e.code == "KeyL" || e.code == "KeyJ") item.run();
  return true;
}

/** Окно «Горячие клавиши»: карточки по группам, в строке — действие слева и клавиши справа. */
function hotkeysModal() {
  const keycaps = keys => keys.map(k => `<kbd>${esc(t(k))}</kbd>`).join(t('<span class="hkor">или</span>'));
  const row = h => `<div><dt>${esc(t(h.title, { n: SEEK_STEP }))}</dt><dd>${keycaps(h.keys)}</dd></div>`;
  const groups = HOTKEY_GROUPS.map(g =>
    `<section class="hkg"><h4>${t(g)}</h4><dl class="hk">${HOTKEYS.filter(h => h.group == g).map(row).join("")}</dl></section>`).join("");
  return `<h3>${t("Горячие клавиши")}</h3><p class="hkn">${t("Работают в любой раскладке, пока курсор не стоит в поле ввода.")}</p>` +
    `<div class="hkgs">${groups}</div><button class="btn g" data-a="closem">${t("Закрыть")}</button>`;
}


/* ==========================================================================
   Полноэкранный режим
   ========================================================================== */

document.addEventListener("fullscreenchange", () => {
  LAYERS.forEach(host);
  // в настоящем полноэкранном режиме у браузера свой выход (Esc, крестик сверху) — своя кнопка не нужна
  $("#fs").classList.toggle("native", document.fullscreenElement === $("#fs"));
  if (!document.fullscreenElement && fsOn()) A.fsx();   // вышли клавишей Esc браузера
});

$("#fs").addEventListener("pointermove", e => {
  fsShowControls();
  // подсказка «Наведите сюда» исчезает навсегда, как только курсор заметно сдвинулся над панелью
  if (S.fsUsed || !(e.target.closest && e.target.closest(".fsi"))) return;
  if (!S.fsP) {
    S.fsP = [e.clientX, e.clientY];
    return;
  }
  if (Math.hypot(e.clientX - S.fsP[0], e.clientY - S.fsP[1]) < 8) return;
  S.fsUsed = true;
  const hint = $("#fs .fshint");
  if (hint) {
    hint.classList.add("gone");
    setTimeout(() => hint.remove(), 800);
  }
});

// На сенсорном экране наведения нет: касание открывает панель управления на 6 секунд
$("#fs").addEventListener("pointerdown", e => {
  fsShowControls();
  if (e.pointerType !== "touch") return;
  const panel = e.target.closest && e.target.closest(".fsi");
  if (!panel) return;
  panel.classList.add("open");
  clearTimeout(panel._t);
  panel._t = setTimeout(() => panel.classList.remove("open"), 6000);
});

$("#fs").addEventListener("pointerup", e => {
  const btn = e.target.closest && e.target.closest("button");
  if (btn && btn.closest(".fsi")) setTimeout(() => btn.blur(), 0);   // без «залипшей» подсветки фокуса
});

// Свайп вниз по плееру на весь экран сворачивает его (как в мобильных плеерах).
// Не считаем свайпом жесты по полосе прокрутки трека и ползунку громкости.
let fsSwipe = null;
$("#fs").addEventListener("touchstart", e => {
  const t = e.touches[0];
  fsSwipe = e.touches.length == 1 && !e.target.closest(".pr,.trk,input") ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
}, { passive: true });
$("#fs").addEventListener("touchend", e => {
  const s = fsSwipe, t = e.changedTouches[0];
  fsSwipe = null;
  if (!s || !t || $("#fs").scrollTop > 0) return;
  const dx = t.clientX - s.x, dy = t.clientY - s.y;
  if (dy > 90 && Math.abs(dx) < dy * .6 && Date.now() - s.at < 700) A.fsx();
}, { passive: true });


/* ==========================================================================
   Игла проигрывателя
   Потянуть по пластинке — перемотка (угол иглы → позиция в треке),
   увести с пластинки — пауза, щелчок — пауза или воспроизведение.
   ========================================================================== */

/** Перетаскивание: игла, старт, сдвинулась ли, текущий угол, точка опоры. */
let armDrag = null, lastSeekAt = 0;

/** Угол, начиная с которого игла стоит на пластинке. */
const ARM_ON_RECORD = 7;

function hideArmHint() {
  S.armUsed = true;
  const hint = $("#np .hint");
  if (!hint) return;
  hint.classList.add("gone");
  setTimeout(() => hint.remove(), 500);
}

/** Точка, вокруг которой поворачивается игла. */
function armPivot() {
  const r = $(".turn").getBoundingClientRect();
  return { x: r.right + 21, y: r.top + 8 };
}

const armAngle = (e, pivot) => clamp(Math.atan2(-(e.clientX - pivot.x), e.clientY - pivot.y) * 180 / Math.PI, 0, 28);
/** Угол → доля трека: от внешней дорожки (11°) к внутренней (24°). */
const armRatio = angle => clamp((angle - 11) / 13, 0, .98);

document.addEventListener("pointerdown", e => {
  const arm = e.target.closest && e.target.closest(".arm");
  if (!arm) return;
  e.preventDefault();
  armDrag = { arm, x: e.clientX, y: e.clientY, moved: false, angle: null, pivot: armPivot() };
  arm.setPointerCapture(e.pointerId);
  arm.style.transition = "none";
});

document.addEventListener("pointermove", e => {
  if (!armDrag) return;
  if (!armDrag.moved && Math.hypot(e.clientX - armDrag.x, e.clientY - armDrag.y) < 5) return;   // ещё не перетаскивание, а щелчок
  armDrag.moved = true;
  const angle = armAngle(e, armDrag.pivot);
  armDrag.angle = angle;
  armDrag.arm.style.rotate = angle + "deg";
  if (angle < ARM_ON_RECORD) return;
  const x = track(S.cur);
  if (!x) return;
  // реальная перемотка не чаще раза в 140 мс, между ними двигаем только интерфейс
  if (performance.now() - lastSeekAt > 140) {
    lastSeekAt = performance.now();
    seekTo(armRatio(angle));
  } else {
    S.pos = armRatio(angle) * x.d;
    tickUi();
  }
});

function armEnd() {
  if (!armDrag) return;
  hideArmHint();
  const { arm, moved, angle } = armDrag;
  armDrag = null;
  arm.style.transition = "";
  arm.style.rotate = "";
  if (!moved) return toggle();
  if (angle < ARM_ON_RECORD) {
    if (S.play) toggle();
  } else {
    seekTo(armRatio(angle));
    if (!S.play) toggle(); else ui();
  }
}

document.addEventListener("pointerup", armEnd);
document.addEventListener("pointercancel", armEnd);

/** Стрелки — перемотка на 5 секунд, Enter — пауза. */
/** Клавиши на игле: ←/→ — перемотка, Enter — пауза. true — клавиша обработана. */
function armKeydown(e) {
  hideArmHint();
  if (e.key == "ArrowRight" || e.key == "ArrowLeft") {
    e.preventDefault();
    nudgePosition(e.key == "ArrowRight" ? SEEK_STEP : -SEEK_STEP);
    return true;
  }
  if (e.key == "Enter") {
    toggle();
    return true;
  }
  return false;
}


/* ==========================================================================
   Картинка на весь экран (обложка альбома, аватар исполнителя)
   Картинка «достаётся» из своей рамки: сначала она обрезана ровно как в рамке (квадрат
   или круг по центру — как background-size: cover) и стоит на её месте, потом раскрывается
   до целой картинки посреди экрана. Пока она открыта, рамка пустая (.lbsrc); при закрытии
   всё идёт в обратном порядке, и картинка «ставится» на место. Подходит для картинок любых
   пропорций: обрезка задаётся clip-path, а не масштабом по одной стороне.
   ========================================================================== */

const LB_RADIUS = 14;   // скругление картинки на весь экран, px

/**
 * Открытая картинка добавляет запись в историю браузера, чтобы кнопка «назад» закрывала её,
 * а не уводила с экрана. Закрыли иначе (крестик, Esc, щелчок) — запись убирается history.back(),
 * а skip говорит обработчику popstate, что этот «назад» — наш и делать ничего не нужно.
 */
const LB_HIST = { skip: false };

/** Размер картинки на весь экран: целиком, с её пропорциями, в пределах 92 % ширины и 88 % высоты окна. */
function zoomSize(img) {
  const ratio = img.naturalWidth / img.naturalHeight || 1;
  const width = Math.min(innerWidth * .92, innerHeight * .88 * ratio);
  return [width, width / ratio];
}

/**
 * Положение «в рамке»: transform переносит картинку на место el, clip-path оставляет от неё ту же часть,
 * что видна в рамке (по центру, с пропорциями рамки), со скруглением рамки (круг — у аватара).
 */
function zoomFrame(el, img, round) {
  const r = el.getBoundingClientRect(), b = img.getBoundingClientRect();
  const w = b.width, h = b.height, frame = r.width / (r.height || 1);
  let cw = w, ch = w / frame;              // видимая в рамке часть — как при background-size: cover
  if (ch > h) {
    ch = h;
    cw = h * frame;
  }
  const scale = r.width / (cw || 1);
  const radius = round ? ch / 2 : parseFloat(getComputedStyle(el).borderTopLeftRadius) / scale || 0;
  const dx = r.left + r.width / 2 - (b.left + w / 2), dy = r.top + r.height / 2 - (b.top + h / 2);
  return {
    transform: `translate(${dx}px,${dy}px) scale(${scale})`,
    clip: `inset(${((h - ch) / 2).toFixed(2)}px ${((w - cw) / 2).toFixed(2)}px round ${radius.toFixed(2)}px)`
  };
}

/** Ставит картинку в положение «в рамке» (или, без frame, — на весь экран). */
function zoomPlace(img, frame) {
  img.style.transform = frame ? frame.transform : "";
  img.style.clipPath = frame ? frame.clip : `inset(0px 0px round ${LB_RADIUS}px)`;
}

function zoomIn(el) {
  const src = el.dataset.src;
  if (!src || $("#lb")) return;
  const round = el.classList.contains("r"), box = document.createElement("div");
  box.id = "lb";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("Изображение на весь экран"));
  box.innerHTML = `<img alt="" src="${esc(absUrl(src))}"><button class="lbx" aria-label="${t("Закрыть")}">${icon("x")}</button>`;
  box._el = el;
  box._round = round;
  document.body.append(box);
  document.body.classList.add("lb-on");
  try {
    history.pushState({ ...(history.state || {}), lb: 1 }, "");
    box._hist = true;
  } catch { /* история недоступна (песочница) — закроется крестиком и Esc */ }

  const img = box.querySelector("img");
  const start = () => {
    if (box._closing) return;
    const [width, height] = zoomSize(img);
    img.style.width = width + "px";
    img.style.height = height + "px";
    img.style.transition = "none";
    zoomPlace(img, zoomFrame(el, img, round));
    el.classList.add("lbsrc");   // картинку «достали» — рамка пустеет
    void box.offsetWidth;
    img.style.transition = "";
    box.classList.add("on");
    zoomPlace(img, null);
  };
  if (img.complete && img.naturalWidth) start(); else img.addEventListener("load", start, { once: true });
  img.addEventListener("error", () => {
    box.remove();
    document.body.classList.remove("lb-on");
    if (box._hist) {   // картинка не загрузилась — её запись в истории тоже не нужна
      LB_HIST.skip = true;
      history.back();
    }
  }, { once: true });
}

/** Закрывает картинку; fromHistory — её закрыла кнопка «назад» браузера (запись истории уже снята). */
function zoomOut(fromHistory) {
  const box = $("#lb");
  if (!box || box._closing) return;
  box._closing = true;
  if (box._hist && !fromHistory) {
    LB_HIST.skip = true;
    history.back();
  }
  document.body.classList.remove("lb-on");
  const img = box.querySelector("img"), el = box._el;
  box.classList.remove("on");
  const back = el && document.contains(el) && el.classList.contains("lbsrc");
  if (back) zoomPlace(img, zoomFrame(el, img, box._round));
  // картинка вернулась в рамку — рамка снова показывает её, а слой исчезает
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (el) el.classList.remove("lbsrc");
    box.remove();
  };
  img.addEventListener("transitionend", e => { if (e.propertyName == "transform") finish(); });
  setTimeout(finish, back ? 760 : 420);
  if (!back) img.style.opacity = "0";
}


/* ==========================================================================
   Вращение пластинки
   Скорость как у настоящего проигрывателя — 33⅓ об/мин, то есть 1,8 с на
   оборот (анимация spin в стилях). Разгон — около полусекунды, остановка
   плавная. Скорость меняется через playbackRate CSS-анимации.
   ========================================================================== */

const SPIN = { cur: 0, to: 0, raf: 0, t0: 0 };

function spinSet(rate) {
  $$(".vr,.alb-rec").forEach(el => el.getAnimations().forEach(anim => {
    if (anim.animationName != "spin") return;
    try { anim.playbackRate = rate; } catch { }
  }));
}

function spinTo(target) {
  SPIN.to = target;
  if (SPIN.raf) return;   // уже разгоняемся или тормозим — новая цель подхватится в цикле
  if (SPIN.cur == target) return spinSet(target);   // заново нарисованные пластинки получают текущую скорость
  SPIN.t0 = performance.now();
  const loop = now => {
    const dt = Math.min(.1, (now - SPIN.t0) / 1000);
    SPIN.t0 = now;
    // экспоненциальное приближение к цели: разгон быстрее (0,5 с), остановка медленнее (0,9 с)
    SPIN.cur += (SPIN.to - SPIN.cur) * (1 - Math.exp(-dt / (SPIN.to > SPIN.cur ? .5 : .9)));
    if (Math.abs(SPIN.to - SPIN.cur) < .01) SPIN.cur = SPIN.to;
    spinSet(SPIN.cur);
    SPIN.raf = SPIN.cur == SPIN.to ? 0 : requestAnimationFrame(loop);
  };
  SPIN.raf = requestAnimationFrame(loop);
}


/* ==========================================================================
   Выбор файла (сейчас — только аватар в настройках профиля)
   Системная кнопка «Выберите файл» заменяется плашкой: иконка или превью
   картинки, имя и размер файла, кнопка «убрать». Сам input остаётся в форме
   (прозрачный поверх плашки), поэтому формы работают как обычно, а файл
   можно перетащить мышью.
   ========================================================================== */

const FP_ICON = '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';

const fpKind = input => /image/.test(input.accept) ? "image" : "";
/** Подпись и подсказка пустой плашки (ключи для t()). */
const FP_TEXT = {
  image: ["Выбрать изображение", "PNG, JPG, WEBP — или перетащите сюда"],
  "": ["Выбрать файл", "или перетащите сюда"]
};

const fmtSize = bytes => bytes < 1048576
  ? Math.max(1, Math.round(bytes / 1024)) + t(" КБ")
  : (bytes / 1048576).toFixed(1).replace(".", ",") + t(" МБ");

/** Приводит плашку в соответствие с выбранным файлом. */
function fpSync(input) {
  const box = input.closest(".fp");
  if (!box) return;
  const file = input.files && input.files[0], isImage = !!(file && /^image\//.test(file.type)), [title, hint] = FP_TEXT[fpKind(input)].map(s => t(s));
  if (box._url) {
    URL.revokeObjectURL(box._url);
    box._url = null;
  }
  box.classList.toggle("has", !!file);
  box.classList.toggle("img", isImage);
  box.querySelector(".fpi").style.backgroundImage = isImage ? `url("${(box._url = URL.createObjectURL(file))}")` : "";
  box.querySelector(".fpt b").textContent = file ? file.name : title;
  box.querySelector(".fpt small").textContent = file ? fmtSize(file.size) + t(" · нажмите, чтобы заменить") : hint;
  box.querySelector(".fpx").hidden = !file;
}

function fpWrap(root) {
  (root.querySelectorAll ? root : document).querySelectorAll("input[type=file]:not([data-fp])").forEach(input => {
    input.dataset.fp = "1";
    const box = document.createElement("span");
    box.className = "fp";
    input.replaceWith(box);
    box.innerHTML = `<span class="fpi">${FP_ICON}</span><span class="fpt"><b></b><small></small></span><button type="button" class="fpx" aria-label="${t("Убрать файл")}" hidden>×</button>`;
    box.prepend(input);
    fpSync(input);
  });
}

document.addEventListener("change", e => {
  if (e.target.matches && e.target.matches("input[type=file][data-fp]")) fpSync(e.target);
}, true);

// «Убрать файл»: в фазе перехвата, чтобы щелчок не дошёл до input под кнопкой
document.addEventListener("click", e => {
  const clear = e.target.closest && e.target.closest(".fpx");
  if (!clear) return;
  e.preventDefault();
  e.stopPropagation();
  const input = clear.closest(".fp").querySelector("input[type=file]");
  input.value = "";
  fpSync(input);
}, true);

document.addEventListener("reset", e => {
  setTimeout(() => e.target.querySelectorAll && e.target.querySelectorAll("input[type=file][data-fp]").forEach(fpSync));
}, true);

["dragenter", "dragover"].forEach(type => document.addEventListener(type, e => {
  const box = e.target.closest && e.target.closest(".fp");
  if (box) box.classList.add("drag");
}));
["dragleave", "drop"].forEach(type => document.addEventListener(type, e => {
  const box = e.target.closest && e.target.closest(".fp");
  if (box) box.classList.remove("drag");
}));

// Поля файлов появляются в окнах и формах динамически — оборачиваем по мере появления
new MutationObserver(mutations => {
  for (const m of mutations) {
    for (const node of m.addedNodes) {
      if (node.nodeType == 1) fpWrap(node.matches && node.matches("input[type=file]") ? node.parentNode : node);
    }
  }
}).observe(document.body, { childList: true, subtree: true });

fpWrap(document);


/* ==========================================================================
   Проверка аудиофайлов (панель модератора → Треки)
   Каждый трек открывается так же, как в плеере, — читаются только метаданные,
   без скачивания файла целиком. Если файл не открылся, сервер спрашивается,
   есть ли он вообще: 404 — файла нет по ссылке, 200 — файл есть, но браузер
   не умеет его воспроизвести.
   ========================================================================== */

const AUDIT = { run: false, done: 0, total: 0, bad: [] };

function audioCheckBox() {
  return `<div class="achk"><div><b>${t("Проверка аудиофайлов")}</b><small>${t("Откроет каждый трек и покажет те, что не воспроизводятся.")}</small></div>` +
    `<button type="button" class="btn p" data-a="audchk"${AUDIT.run ? " disabled" : ""}>${AUDIT.run ? t("Проверяю…") : t("Проверить все треки")}</button>` +
    `<div id="achr">${audioCheckResult()}</div></div>`;
}

function audioCheckResult() {
  if (!AUDIT.total) return "";
  const head = AUDIT.run ? `${t("Проверено")} ${AUDIT.done} ${t("из")} ${AUDIT.total}…`
    : AUDIT.bad.length ? `${t("Не работают")} ${AUDIT.bad.length} ${t("из")} ${AUDIT.total}:`
    : `${t("Все")} ${AUDIT.total} ${t("треков открываются.")}`;
  if (!AUDIT.bad.length) return `<p class="achh">${head}</p>`;
  return `<p class="achh">${head}</p><ul class="achl">` +
    AUDIT.bad.map(b => `<li><b>#${b.id} ${esc(b.t)}</b> <small>${esc(b.al)} · ${esc(b.why)}</small><code>${esc(b.url)}</code></li>`).join("") + `</ul>` +
    (AUDIT.run ? "" : `<button type="button" class="btn g" data-a="audcopy">${t("Скопировать список")}</button>`);
}

/** Открывается ли файл в браузере: { ok } или { ok: false, code | why }. */
function probeAudio(url) {
  return new Promise(resolve => {
    const probe = new Audio();
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      probe.removeAttribute("src");
      probe.load();   // освобождает сетевое соединение
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, why: t("нет ответа за 20 секунд") }), 20000);
    probe.preload = "metadata";
    probe.onloadedmetadata = () => finish({ ok: true });
    probe.onerror = () => finish({ ok: false, code: probe.error && probe.error.code });
    probe.src = url;
  });
}

/** Причина ошибки по ответу сервера на HEAD-запрос. */
async function whyBroken(url, mediaErrorCode) {
  let status = 0;
  try { status = (await fetch(url, { method: "HEAD", cache: "no-store" })).status; } catch { }
  if (status == 404) return t("файла нет по этой ссылке (404)");
  if (status == 401 || status == 403) return t("доступ к файлу закрыт (") + status + ")";
  if (status >= 200 && status < 300) return t("файл есть, но браузер не может его воспроизвести (формат/кодек)");
  if (status) return t("ошибка сервера ") + status;
  return mediaErrorCode == 4 ? t("ссылка не открывается или формат не поддерживается") : t("ссылка не открывается");
}

async function runAudioCheck() {
  if (AUDIT.run) return;
  const list = T.filter(canPlay);
  Object.assign(AUDIT, { run: true, done: 0, total: list.length, bad: [] });
  const repaint = () => {
    const box = $(".achk");
    if (box) box.outerHTML = audioCheckBox();
  };
  repaint();
  await runPool(list, 4, async x => {
    const url = audioSrc(x), result = await probeAudio(url);
    if (!result.ok) AUDIT.bad.push({ id: x.id, t: x.t, al: album(x.al).n || "", url, why: result.why || await whyBroken(url, result.code) });
    AUDIT.done++;
    if (AUDIT.done % 5 == 0 || AUDIT.done == AUDIT.total) repaint();   // не перерисовываем на каждый трек
  });
  AUDIT.bad.sort((a, b) => a.id - b.id);
  AUDIT.run = false;
  repaint();
  toast(AUDIT.bad.length ? `${t("Не работают")} ${AUDIT.bad.length} ${t("трек(ов)")}` : t("Все треки открываются"));
}

/** Список неработающих треков в буфер обмена — табличкой для Excel. */
async function copyAudioCheck() {
  const text = AUDIT.bad.map(b => `#${b.id}\t${b.t}\t${b.al}\t${b.why}\t${b.url}`).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast(t("Список скопирован"));
  } catch {
    toast(t("Не удалось скопировать"));
  }
}


/* ==========================================================================
   Запуск
   ========================================================================== */

/** Акцентный цвет с прошлого раза — чтобы логотип и кнопки не ждали загрузки каталога. */
function restoreAccent() {
  try {
    const pair = JSON.parse(localStorage.getItem("echo.ac") || "null");
    if (!Array.isArray(pair) || pair.length != 2) return;
    const root = document.documentElement.style;
    root.setProperty("--a", pair[0]);
    root.setProperty("--b", pair[1]);
    S.ac = pair;
  } catch { }
}

restoreAccent();
localizeStatic();          // подписи из index.html — на выбранном языке
applyTheme(themePref());   // заодно раскрашивает акцент из S.ac
volumeUi();
render();
boot();
