using System.Net;
using System.Net.Sockets;

/// <summary>
/// HTTP-клиент для запросов сервера к внешним адресам (скачивание трека из облака).
///
/// Защита от SSRF: адрес берётся из базы, и без проверки сервер можно было бы попросить
/// «скачать» http://localhost:…, http://192.168.…, http://169.254.169.254/ (метаданные облачной
/// машины) и получить содержимое внутренних сервисов. Проверяется IP, к которому реально идёт
/// подключение, — после разрешения DNS и на каждом редиректе, поэтому подмена через DNS тоже не пройдёт.
/// </summary>
public static class SafeHttp
{
    public static HttpClient Create(TimeSpan timeout) => new(new SocketsHttpHandler
    {
        AllowAutoRedirect = true,
        MaxAutomaticRedirections = 3,
        ConnectTimeout = TimeSpan.FromSeconds(10),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectCallback = ConnectToPublicAddressAsync
    })
    {
        Timeout = timeout
    };

    private static async ValueTask<Stream> ConnectToPublicAddressAsync(SocketsHttpConnectionContext context, CancellationToken ct)
    {
        var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, ct);

        // Если хоть один адрес имени внутренний — не подключаемся вовсе: так не сработает и запись
        // DNS, в которой публичный адрес перемешан с внутренним
        if (addresses.Length == 0 || !addresses.All(IsPublic))
            throw new HttpRequestException("Адрес недоступен для запросов сервера");

        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(addresses, context.DnsEndPoint.Port, ct);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    /// <summary>Публичный адрес интернета: не локальный, не частная сеть, не служебный диапазон.</summary>
    public static bool IsPublic(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (IPAddress.IsLoopback(ip) || ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any) || ip.Equals(IPAddress.Broadcast))
            return false;

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            return !(b[0] == 0                                   // 0.0.0.0/8
                || b[0] == 10                                    // 10.0.0.0/8
                || b[0] == 100 && b[1] >= 64 && b[1] <= 127      // 100.64.0.0/10 — CGNAT
                || b[0] == 127                                   // 127.0.0.0/8
                || b[0] == 169 && b[1] == 254                    // 169.254.0.0/16 — link-local, метаданные облака
                || b[0] == 172 && b[1] >= 16 && b[1] <= 31       // 172.16.0.0/12
                || b[0] == 192 && b[1] == 0 && b[2] == 0         // 192.0.0.0/24
                || b[0] == 192 && b[1] == 168                    // 192.168.0.0/16
                || b[0] == 198 && (b[1] == 18 || b[1] == 19)     // 198.18.0.0/15
                || b[0] >= 224);                                 // multicast и зарезервированные
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = ip.GetAddressBytes();
            return !(ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast
                || (b[0] & 0xFE) == 0xFC);                       // fc00::/7 — частные адреса IPv6
        }

        return false;
    }
}
