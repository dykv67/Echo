using Microsoft.EntityFrameworkCore;

/// <summary>
/// Контекст EF Core для music_app.db. Схема базы старше кода: таблицы, появившиеся позже,
/// досоздаёт DatabaseSchema при запуске, а здесь описаны только ключи и связи.
/// </summary>
public class EchoDbContext(DbContextOptions<EchoDbContext> options) : DbContext(options)
{
    // Каталог
    public DbSet<Artist> Artists => Set<Artist>();
    public DbSet<Album> Albums => Set<Album>();
    public DbSet<Track> Tracks => Set<Track>();
    public DbSet<TrackArtist> TrackArtists => Set<TrackArtist>();
    public DbSet<Genre> Genres => Set<Genre>();
    public DbSet<DailyTrack> DailyTracks => Set<DailyTrack>();

    // Пользователи и их библиотека
    public DbSet<User> Users => Set<User>();
    public DbSet<EmailCode> EmailCodes => Set<EmailCode>();
    public DbSet<RevokedToken> RevokedTokens => Set<RevokedToken>();
    public DbSet<Feedback> Feedback => Set<Feedback>();
    public DbSet<CodeReport> CodeReports => Set<CodeReport>();
    public DbSet<Playlist> Playlists => Set<Playlist>();
    public DbSet<PlaylistTrack> PlaylistTracks => Set<PlaylistTrack>();
    public DbSet<Favorite> Favorites => Set<Favorite>();
    public DbSet<PlaylistLike> PlaylistLikes => Set<PlaylistLike>();
    public DbSet<AlbumLike> AlbumLikes => Set<AlbumLike>();
    public DbSet<ArtistLike> ArtistLikes => Set<ArtistLike>();
    public DbSet<TrackDislike> TrackDislikes => Set<TrackDislike>();
    public DbSet<ArtistDislike> ArtistDislikes => Set<ArtistDislike>();

    // Статистика прослушиваний
    public DbSet<Listen> Listens => Set<Listen>();
    public DbSet<GuestListen> GuestListens => Set<GuestListen>();
    public DbSet<GuestLink> GuestLinks => Set<GuestLink>();
    public DbSet<PlayTicket> PlayTickets => Set<PlayTicket>();
    public DbSet<Skip> Skips => Set<Skip>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<Favorite>().HasKey(f => new { f.UserID, f.TrackID });
        modelBuilder.Entity<PlaylistTrack>().HasKey(pt => new { pt.PlaylistID, pt.TrackID });
        modelBuilder.Entity<PlaylistLike>().HasKey(l => new { l.UserID, l.PlaylistID });
        modelBuilder.Entity<AlbumLike>().HasKey(l => new { l.UserID, l.AlbumID });
        modelBuilder.Entity<ArtistLike>().HasKey(l => new { l.UserID, l.ArtistID });
        modelBuilder.Entity<TrackDislike>().HasKey(d => new { d.UserID, d.TrackID });
        modelBuilder.Entity<ArtistDislike>().HasKey(d => new { d.UserID, d.ArtistID });
        modelBuilder.Entity<TrackArtist>().HasKey(f => new { f.TrackID, f.Position });

        modelBuilder.Entity<Track>()
            .HasOne(t => t.Album)
            .WithMany()
            .HasForeignKey(t => t.AlbumID)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Album>()
            .HasOne(a => a.Artist)
            .WithMany()
            .HasForeignKey(a => a.ArtistID)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
