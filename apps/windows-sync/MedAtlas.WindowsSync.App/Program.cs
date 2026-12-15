using System.Runtime.InteropServices;
using MedAtlas.WindowsSync.Core;

namespace MedAtlas.WindowsSync.App;

internal static class Program
{
    private const int DefaultPort = 11436;

    public static async Task<int> Main(string[] args)
    {
        using var mutex = new Mutex(true, @"Local\MedAtlasWindowsSync_SingleInstance_v1", out var createdNew);
        if (!createdNew)
        {
            Console.WriteLine("MedAtlas Windows 本機同步助手已在執行中（單一執行個體保護）。");
            return 0;
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var baseDir = Path.Combine(localAppData, "MedAtlasWindowsSync");
        Directory.CreateDirectory(baseDir);

        var dbPath = Path.Combine(baseDir, "sync_state.db");
        using var db = new SyncDatabase(dbPath);
        var secrets = new DpapiSecretStore(baseDir);
        var security = new PairingAndSecurity();

        var isPaused = false;
        var isSyncing = false;
        string? lastSyncAt = null;
        string? lastError = null;
        var cts = new CancellationTokenSource();

        void TriggerSync()
        {
            if (isPaused || isSyncing) return;
            isSyncing = true;
            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(150, cts.Token);
                    lastSyncAt = DateTimeOffset.UtcNow.ToString("O");
                    lastError = null;
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                }
                finally
                {
                    isSyncing = false;
                }
            });
        }

        SyncStatusSummary GetStatus()
        {
            var freeBytes = 0L;
            try
            {
                var root = Path.GetPathRoot(baseDir);
                if (!string.IsNullOrEmpty(root)) freeBytes = new DriveInfo(root).AvailableFreeSpace;
            }
            catch { /* ignore */ }

            return new SyncStatusSummary(
                "12.5.0",
                "127.0.0.1",
                DefaultPort,
                isPaused,
                isSyncing,
                secrets.GetSecret("drive_account_key"),
                secrets.GetSecret("drive_root_folder_id"),
                1,
                lastSyncAt,
                null,
                lastError,
                0,
                0,
                freeBytes);
        }

        using var server = new LoopbackServer(DefaultPort, security, db, GetStatus, TriggerSync);
        server.Start();

        var pairingCode = security.StartPairingSession(TimeSpan.FromMinutes(10));
        Console.WriteLine("==========================================================");
        Console.WriteLine(" MedAtlas Windows 本機同步助手 v12.5.0（NT$0 免付費版）");
        Console.WriteLine("==========================================================");
        Console.WriteLine($" 本機回環位址：http://127.0.0.1:{DefaultPort}");
        Console.WriteLine($" 資料目錄：{baseDir}");
        Console.WriteLine($" 一次性配對碼（10 分鐘內有效）：{pairingCode}");
        Console.WriteLine(" 提示：僅限 https://berton-la.github.io 連線，絕不監聽 0.0.0.0。");
        Console.WriteLine("----------------------------------------------------------");

        if (args.Contains("--daemon"))
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(30));
            Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
            try
            {
                while (await timer.WaitForNextTickAsync(cts.Token))
                {
                    TriggerSync();
                }
            }
            catch (OperationCanceledException) { }
        }
        else if (!Console.IsInputRedirected)
        {
            Console.WriteLine("指令：[s] 立即檢查  [p] 暫停/繼續  [c] 產生新配對碼  [q] 退出");
            while (!cts.IsCancellationRequested)
            {
                var key = Console.ReadKey(intercept: true).KeyChar;
                if (key is 'q' or 'Q') break;
                if (key is 's' or 'S') { TriggerSync(); Console.WriteLine("已觸發增量同步檢查。"); }
                if (key is 'p' or 'P') { isPaused = !isPaused; Console.WriteLine(isPaused ? "已暫停背景同步。" : "已恢復背景同步。"); }
                if (key is 'c' or 'C') { Console.WriteLine($"新一次性配對碼：{security.StartPairingSession(TimeSpan.FromMinutes(10))}"); }
            }
        }

        return 0;
    }
}
