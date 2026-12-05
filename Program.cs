using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.EntityFrameworkCore;

// Медиа каталога хранятся в облаке, в базу пишутся ссылки. Единственный файл, который принимает
// сервер, — аватар пользователя: он сохраняется в wwwroot/uploads (см. LocalFiles).
// Защита на уровне HTTP (лимиты, заголовки, CORS, ошибки) собрана в Infrastructure/Security.cs.

var builder = WebApplication.CreateBuilder(args);

// Файл secrets.json сохраняет совместимость с прежними настройками.
// Локальные User Secrets имеют приоритет над ним, а переменные окружения над обоими.
builder.Configuration.AddJsonFile("secrets.json", optional: true, reloadOnChange: false);
if (builder.Environment.IsDevelopment())
    builder.Configuration.AddUserSecrets<Program>(optional: true);
builder.Configuration.AddEnvironmentVariables();

builder.AddEchoServerLimits();
builder.Services.AddEchoForwardedHeaders(builder.Configuration);
builder.Services.AddEchoCors(builder.Configuration, builder.Environment);
builder.Services.AddEchoRateLimits();
builder.Services.AddHsts(options => options.MaxAge = TimeSpan.FromDays(180));

// Сжатие ответов (Brotli, для старых клиентов — gzip): страница, скрипты, стили и JSON каталога
// уходят в несколько раз меньшими. Аудио и картинки не трогаются — они уже сжаты.
// Ответы, где бывает токен входа (/api/auth, /api/users/me), не сжимаются — см. конвейер ниже: так
// атаки на сжатие по HTTPS (BREACH) не к чему применить, а выигрыша на этих коротких ответах всё равно нет.
builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
});

builder.Services.AddControllers();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<Mailer>();   // письма с кодами подтверждения (SMTP)
CloudUrl.Configure(builder.Configuration);   // разрешённые хранилища медиа (Media:Hosts)
Greetings.Configure(builder.Configuration);  // персональные приветствия при открытии сайта

// База лежит рядом с проектом и должна уже содержать данные: пустую создавать не даём
var dbPath = Path.Combine(builder.Environment.ContentRootPath, "music_app.db");
Console.WriteLine($"[Echo] База данных: {dbPath}");
if (!File.Exists(dbPath) || new FileInfo(dbPath).Length == 0)
    throw new FileNotFoundException($"База данных не найдена или пуста: {dbPath}. Положите туда music_app.db с данными.");

builder.Services.AddDbContext<EchoDbContext>(options => options.UseSqlite($"Data Source={dbPath};Mode=ReadWrite"));

var app = builder.Build();

// Режим разработки — только для своего компьютера: в нём выключена CSP, наружу уходят подробности
// ошибок, а коды из писем печатаются в консоль. Обычный «dotnet run» включает его из launchSettings.json
if (app.Environment.IsDevelopment())
    Console.WriteLine("[Echo] Режим разработки. На открытом сервере запускайте опубликованный сайт с ASPNETCORE_ENVIRONMENT=Production (см. README)");

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<EchoDbContext>();
    DatabaseSchema.UseWriteAheadLog(db);
    DatabaseSchema.Ensure(db);
}

// Порядок важен: сначала настоящий IP клиента (от него считаются лимиты), затем обработка ошибок,
// HTTPS и заголовки — они нужны любому ответу, затем CORS и лимиты — до работы с базой
app.UseForwardedHeaders();
app.UseEchoErrors();
app.UseEchoBadRequests();
// Сжатие — до всего, что пишет ответ (API и файлы фронтенда), кроме ответов с токеном входа
static bool MayCarryToken(PathString path) => path.StartsWithSegments("/api/auth") || path.StartsWithSegments("/api/users/me");
app.UseWhen(context => !MayCarryToken(context.Request.Path), branch => branch.UseResponseCompression());
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();                // браузер запомнит: сайт открывать только по HTTPS
    app.UseHttpsRedirection();
}
app.UseEchoSecurityHeaders();
app.UseCors();
app.UseRateLimiter();
app.UseBanGuard();
app.UseMediaFiles();

app.MapControllers();
app.MapFrontend();

app.Run();
