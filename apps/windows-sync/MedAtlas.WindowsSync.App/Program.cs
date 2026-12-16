using System.Text.Json;
using MedAtlas.WindowsSync.Core;
using Microsoft.Win32;

namespace MedAtlas.WindowsSync.App;

internal static class Program
{
    [STAThread]
    public static int Main(string[] args)
    {
        if(args.Contains("--library-self-test"))return Task.Run(LibrarySmoke.Run).GetAwaiter().GetResult();
        if(args.Contains("--login-self-test"))return LoginSmoke.Run().GetAwaiter().GetResult();
        if(args.Contains("--self-test"))return Smoke().GetAwaiter().GetResult();
        using var mutex=new Mutex(false,@"Local\MedAtlasWindowsSync_SingleInstance_v1",out var created);
        if(!created){MessageBox.Show("助手已開啟，請在通知區按兩下 MedAtlas。");return 0;}
        ApplicationConfiguration.Initialize();
        try
        {
            using var window=new SyncWindow(args.Contains("--tray"));
            Application.Run(window);
            return 0;
        }
        catch {MessageBox.Show("無法開啟本機設定，請確認目前 Windows 使用者和資料夾權限。");return 1;}
    }
    static async Task<int> Smoke()
    {
        using var db=new SyncDatabase(":memory:");
        var api=new LoopbackServer(11436,new(),db,()=>new("12.5.4","127.0.0.1",11436,false,false,null,null,1,null,null,null,0,0,0),()=>false,_=>Task.FromResult(false));
        await using var app=WindowsLocalHost.Create(api);
        await app.StartAsync();
        using var http=new HttpClient(new HttpClientHandler{UseProxy=false});
        const string url="http://127.0.0.1:11436/health";
        if((int)(await http.GetAsync(url)).StatusCode!=403)return 1;
        http.DefaultRequestHeaders.Add("Origin",PairingAndSecurity.OfficialOrigin);
        if(!(await http.GetStringAsync(url)).Contains("12.5.4"))return 2;
        if((int)(await http.GetAsync("http://127.0.0.1:11436/status")).StatusCode!=401)return 3;
        await app.StopAsync();
        Console.WriteLine("PASS loopback health, origin, signed status required");
        return 0;
    }
}

internal sealed class SyncWindow:Form
{
    readonly string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MedAtlasWindowsSync");
    readonly HttpClient http=new(new HttpClientHandler{AllowAutoRedirect=false}){Timeout=TimeSpan.FromSeconds(60)};
    readonly GoogleCatalog google;
    readonly DpapiSecretStore store;
    readonly PairingAndSecurity pairing=new();
    readonly CancellationTokenSource stop=new();
    readonly System.Windows.Forms.Timer timer=new(){Interval=30*60*1000};
    readonly NotifyIcon tray=new(){Icon=SystemIcons.Application,Text="MedAtlas 教材同步",Visible=true};
    readonly Label message=new(){Width=555,Height=80};
    readonly Label code=new(){Width=555,Height=32};
    Button? pause;
    readonly TextBox mail=new(){Width=440,PlaceholderText="輸入 Google Drive 帳號信箱，登入時會核對"};
    DriveGrant? grant;
    DriveBoundary? cfg;
    volatile bool busy,paused;
    bool exit;
    volatile ShelfSnapshot? shelf;
    record LocalChoice(string Scope,long Generation,string Folder);
    string cache=>Path.Combine(dir,"cache-v1");
    CancellationTokenSource? scan;
    volatile SyncStatusSummary state=new("12.5.4","127.0.0.1",11436,false,false,null,null,1,null,null,null,0,0,0);
    const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
    string DbPath=>Path.Combine(dir,"catalog-v2.db");

    public SyncWindow(bool startHidden)
    {
        google=new(http);
        store=new(dir);
        grant=Read<DriveGrant>("grant");
        cfg=Read<DriveBoundary>("boundary");
        paused=store.GetSecret("paused")=="yes";
        Text="MedAtlas 12.5.4    |    Google Drive 唯讀同步";
        AutoScaleMode=AutoScaleMode.Dpi;
        Font=new Font("Microsoft JhengHei UI",10);
        ClientSize=new Size(620,620);
        StartPosition=FormStartPosition.CenterScreen;
        var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(18),AutoScroll=true,FlowDirection=FlowDirection.TopDown,WrapContents=false};
        Controls.Add(panel);
        void Hint(string txt)=>panel.Controls.Add(new Label{Text=txt,Width=550,Height=36});
        Button Add(string title,EventHandler action)
        {
            Button b=new(){Text=title,AutoSize=true,Padding=new Padding(8,4,8,4)};
            b.Click+=action;panel.Controls.Add(b);return b;
        }
        Hint("檢查間隔（分鐘）。關閉視窗會留在通知區，電腦關機時暫停。");
        var interval=new NumericUpDown{Minimum=10,Maximum=1440,Value=int.TryParse(store.GetSecret("minutes"),out var n)?Math.Clamp(n,10,1440):30};
        timer.Interval=(int)interval.Value*60000;
        interval.ValueChanged+=(_,_)=>{
            try{store.SetSecret("minutes",interval.Value.ToString());timer.Interval=(int)interval.Value*60000;}
            catch{message.Text="無法保存間隔。";}
        };
        panel.Controls.Add(interval);
        SystemEvents.PowerModeChanged+=Wake;
        System.Net.NetworkInformation.NetworkChange.NetworkAvailabilityChanged+=Online;
        panel.Controls.Add(mail);
        Add("1   選取 Desktop OAuth JSON 並登入 Google",async (_,_)=>await Login());
        panel.Controls.Add(message);
        retryBrowser.Click+=(_,_)=>OpenBrowser();
        copyUrl.Click+=(_,_)=>{
            if(pendingUrl==null)return;
            try{Clipboard.SetText(pendingUrl);message.Text="已複製。請在同一台電腦開啟瀏覽器，按 Ctrl＋L、Ctrl＋V、Enter。請勿分享此網址。";}
            catch{urlBox.Focus();urlBox.SelectAll();message.Text="請在已選取的網址按 Ctrl＋C，再貼到瀏覽器的網址列。";}
        };
        cancelLogin.Click+=(_,_)=>pendingLogin?.Cancel();
        fallback.Controls.AddRange([retryBrowser,copyUrl,cancelLogin,urlBox]);
        panel.Controls.Add(fallback);
        Add("2   產生配對碼",(_,_)=>code.Text="本機配對碼    "+pairing.StartPairingSession(TimeSpan.FromMinutes(10))+"    ·    10 分鐘內有效，限用一次");
        panel.Controls.Add(code);
        Hint("3   在 MedAtlas 首頁配對，選「啟用教材清冊同步」，回此視窗核准。");
        Add("選擇額外的本機教材資料夾",async (_,_)=>{
            if(busy||cfg?.Prepare!=true||grant?.AccountKey!=cfg.AccountKey){message.Text="請先配對並核准教材下載。";return;}
            using var pick=new FolderBrowserDialog{Description="只選已授權、允許離線的教材資料夾，勿選整個下載區",UseDescriptionForTitle=true};
            if(pick.ShowDialog(this)!=DialogResult.OK)return;
            var path=pick.SelectedPath;
            if(!GoogleCatalog.SafeRoot(path,cache)){message.Text="請選本機一般資料夾，排除磁碟根目錄、助手快取和連結。";return;}
            if(!Confirm($"允許掃描此資料夾和子資料夾，將教材與索引分享給本帳號的已配對瀏覽器？\n{path}"))return;
            store.SetSecret("local",JsonSerializer.Serialize(new LocalChoice(cfg.Scope,cfg.Generation,path)));
            await RunScan();
        });
        Add("停止本機資料夾掃描",async (_,_)=>{if(!busy&&Confirm("停止掃描額外的資料夾，保留學習紀錄？")){
            store.DeleteSecret("local");shelf=null;await RunScan();
        }});
        Add("立即更新清冊",async (_,_)=>await RunScan(true));
        pause=Add(paused?"繼續同步":"暫停同步",async (sender,_)=>{
            try {store.SetSecret("paused",paused?"no":"yes");}
            catch {message.Text="無法保存暫停設定。";return;}
            paused=!paused;
            ((Button)sender!).Text=paused?"繼續同步":"暫停同步";
            if(paused){scan?.Cancel();Status("已暫停。");}else await RunScan();
        });
        var startup=new CheckBox{Text="登入 Windows 後在背景啟動",AutoSize=true};
        try {using var k=Registry.CurrentUser.OpenSubKey(RunKey);startup.Checked=k?.GetValue("MedAtlasSync")!=null;}
        catch { startup.Enabled=false; }
        startup.Click+=(_,_)=>{
            try {
                using var k=Registry.CurrentUser.CreateSubKey(RunKey);
                if(startup.Checked)k.SetValue("MedAtlasSync","\""+Environment.ProcessPath+"\" --tray");
                else k.DeleteValue("MedAtlasSync",false);
            } catch {startup.Checked=!startup.Checked;message.Text="目前無法修改登入啟動設定。";}
        };
        panel.Controls.Add(startup);

        Add("撤銷全部瀏覽器配對",(_,_)=>{
            if(!Confirm("撤銷所有已配對瀏覽器？學習資料將保留。"))return;
            using var db=new SyncDatabase(DbPath);db.RevokeAll();code.Text="已撤銷配對。";
        });
        tray.DoubleClick+=(_,_)=>Reveal();
        tray.ContextMenuStrip=new();
        tray.ContextMenuStrip.Items.Add("開啟",null,(_,_)=>Reveal());
        tray.ContextMenuStrip.Items.Add("中斷本機授權",null,(_,_)=>{
            if(busy||MessageBox.Show("移除本機 Google 授權與同步設定？雲端授權可另至 Google 帳戶撤銷。","MedAtlas",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
            try{store.DeleteSecret("grant"); grant=null; cfg=null;store.DeleteSecret("boundary");Status("已中斷。");}
            catch{Status("請確認設定權限。");}
        });
        tray.ContextMenuStrip.Items.Add("結束",null,(_,_)=>{exit=true;Close();});
        FormClosing+=(_,e)=>{if(!exit && e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();}};
        FormClosed+=(_,_)=>{SystemEvents.PowerModeChanged-=Wake;
            System.Net.NetworkInformation.NetworkChange.NetworkAvailabilityChanged-=Online;timer.Stop();stop.Cancel();tray.Dispose();http.Dispose();};
        timer.Tick+=async (_,_)=>await RunScan();
        Shown+=async (_,_)=>{
            if(startHidden&&cfg!=null)Hide();
            try {
                using var db=new SyncDatabase(DbPath);
                var api=new LoopbackServer(11436,pairing,db,()=>state,Trigger,
                    d=>OnWindow(()=>Task.FromResult(Confirm($"配對來源 {d.Origin}\n請比對網頁指紋 {d.Fingerprint}，確認相同才同意。"))),
                    c=>OnWindow(()=>Configure(c))){ReadShelf=(scope,gen,part,handle)=>GoogleCatalog.Part(cache,shelf,scope,gen,part,handle)};
                await using var host=WindowsLocalHost.Create(api);
                await host.StartAsync(stop.Token);
                timer.Start();
                await RunScan();
                await Task.Delay(Timeout.Infinite,stop.Token);
            } catch(OperationCanceledException) when(stop.IsCancellationRequested){}
              catch {timer.Stop();Reveal();Status("助手啟動失敗，請檢查本機 11436 連接埠和資料夾權限。");}
        };
    }

    void Wake(object? sender,PowerModeChangedEventArgs e){if(e.Mode==PowerModes.Resume)Trigger();}
    void Online(object? sender,System.Net.NetworkInformation.NetworkAvailabilityEventArgs e){if(e.IsAvailable)Trigger();}
    T? Read<T>(string key) where T:class => store.GetSecret(key) is string json?JsonSerializer.Deserialize<T>(json):null;
    void Reveal(){Show();WindowState=FormWindowState.Normal;Activate();}
    bool Confirm(string text)
    {
        Reveal();
        var deadline=Environment.TickCount64+60000;
        return MessageBox.Show(this,text,"MedAtlas",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes
            && Environment.TickCount64<deadline;
    }
    Task<bool> OnWindow(Func<Task<bool>> action)
    {
        var pending=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        BeginInvoke(async ()=>{try{pending.TrySetResult(await action());}catch{pending.TrySetResult(false);}});
        return pending.Task;
    }
    void Status(string text,string? error=null)
    {
        state=state with {AccountKey=grant?.AccountKey,RootFolderId=grant==null?null:cfg?.RootFolderId,
            Generation=cfg?.Generation??1,IsSyncing=busy,FreeDiskBytes=new DriveInfo(Path.GetPathRoot(dir)!).AvailableFreeSpace,IsPaused=paused,LastError=error};
        message.Text=text;
        if(pause!=null)pause.Text=paused?"繼續同步":"暫停同步";
    }
    readonly Button retryBrowser = new(){Text="重新開啟 Google",AutoSize=true};
    readonly Button copyUrl = new(){Text="複製 Google 授權網址",AutoSize=true};
    readonly Button cancelLogin = new(){Text="取消登入",AutoSize=true};
    readonly TextBox urlBox = new(){ReadOnly=true,Width=525,ShortcutsEnabled=true};
    readonly FlowLayoutPanel fallback = new(){Visible=false, Width=555, Height=96,AutoScroll=true};
    string? pendingUrl;
    CancellationTokenSource? pendingLogin;
    void OpenBrowser()
    {
        if(pendingUrl==null)return;
        try{
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(pendingUrl){UseShellExecute=true})?.Dispose();
            message.Text="請在瀏覽器選擇相同的 Google 帳號。若沒有開啟，按「複製 Google 授權網址」，貼到這台電腦的 Chrome 網址列。五分鐘內有效。";
        }catch{
            message.Text="Windows 未能開啟瀏覽器。按「複製 Google 授權網址」，貼到這台電腦的 Chrome 網址列後按 Enter。";
        }
    }
    Task ShowLogin(string url)
    {
        pendingUrl=url;
        urlBox.Text=url;
        fallback.Visible=true;
        OpenBrowser();
        return Task.CompletedTask;
    }
    void ClearLogin()
    {
        pendingUrl=null;
        urlBox.Clear();
        fallback.Visible=false;
    }
    async Task Login()
    {
        if(busy){message.Text=pendingUrl==null?"助手正在處理中，請稍候。":"登入正在進行，請按「複製 Google 授權網址」或取消登入。";return;}
        var email=mail.Text.Trim();
        if(!System.Net.Mail.MailAddress.TryCreate(email,out var addr)||addr.Address!=email){message.Text="請先輸入要比對的 Google 信箱。";return;}
        using var pick=new OpenFileDialog{Filter="Desktop OAuth JSON|*.json",RestoreDirectory=true,
            InitialDirectory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads")};
        if(pick.ShowDialog(this)!=DialogResult.OK)return;
        busy=true;
        mail.Enabled=false;
        pendingLogin=CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        string step="啟動登入";
        void Stage(string text){step=text;Status(text);}
        string? failure=null;
        try {
            var g=await DesktopLogin.Authorize(pick.FileName,email,google,Stage,ShowLogin,ClearLogin,pendingLogin.Token);
            pendingLogin.Token.ThrowIfCancellationRequested();
            if((cfg!=null&&cfg.AccountKey!=g.AccountKey)||(grant!=null&&grant.AccountKey!=g.AccountKey))
                throw new LoginProblem("這個帳號與已設定的教材庫不同。請選回原帳號。");
            Stage("正在加密保存本機授權…");
            store.SetSecret("grant",JsonSerializer.Serialize(g));grant=g;
        }
        catch(LoginProblem e){failure=e.Message;}
        catch(OperationCanceledException){failure=pendingLogin.IsCancellationRequested?"已取消登入。":"連線逾時，請檢查網路後重試。";}
        catch(HttpRequestException e){failure=step+" 連線失敗。"+(e.StatusCode==null?"請檢查網路。":"HTTP "+(int)e.StatusCode);}
        catch(Exception e){failure=step+" 失敗（"+e.GetType().Name+"）。請回報此步驟與錯誤類型，勿傳送授權網址或憑證。";}
        finally{
            ClearLogin();
            pendingLogin.Dispose();pendingLogin=null;
            mail.Enabled=true;
            busy=false;
        }
        if(stop.IsCancellationRequested)return;
        Reveal();
        if(failure!=null){Status(failure);return;}
        await RunScan();
    }
    async Task<string> Token(CancellationToken ct)
    {
        var g=grant??throw new UnauthorizedAccessException();
        var t=await google.Exchange(new(){["client_id"]=g.ClientId,["client_secret"]=g.ClientSecret,
            ["refresh_token"]=g.RefreshToken,["grant_type"]="refresh_token"},ct);
        if(!string.IsNullOrEmpty(t.Refresh) && t.Refresh!=g.RefreshToken){
            var next=g with {RefreshToken=t.Refresh};
            store.SetSecret("grant",JsonSerializer.Serialize(next)); grant=next;
        }
        return t.Access;
    }
    async Task<bool> Configure(DriveBoundary incoming)
    {
        if(busy||grant==null||incoming.AccountKey!=grant.AccountKey){Reveal();message.Text="請先登入與網站相同的 Drive 帳號，並等候掃描結束。";return false;}
        busy=true;
        var accepted=false;
        try {
            var next=incoming with {Prepare=true,Generation=Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),(cfg?.Generation??0)+1)};
            using var limit=CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
            limit.CancelAfter(TimeSpan.FromSeconds(100));
            var name=await google.CheckRoot(next,await Token(limit.Token),limit.Token);
            if(!Confirm($"允許背景掃描「{name}」及網頁已核准的 {next.ApprovedFolders.Length} 個外部資料夾？\n會下載可授權的教材與索引至本機，已配對的瀏覽器可讀取。\n根目錄 ID {next.RootFolderId}"))return false;
            limit.Token.ThrowIfCancellationRequested();
            store.SetSecret("boundary",JsonSerializer.Serialize(next));
            cfg=next;shelf=null;
            state=state with {LastSyncAt=null,TotalIndexedMaterials=0};
            accepted=true;
            return true;
        } catch {message.Text="設定未生效。請確認 Drive 帳號、根目錄和連線。";return false;}
        finally{busy=false;if(accepted){Status("已更新範圍。");BeginInvoke(async ()=>await RunScan());}}
    }
    bool Trigger()
    {
        if(busy||paused||state.RootFolderId==null)return false;
        BeginInvoke(async ()=>await RunScan());return true;
    }
    async Task RunScan(bool force=false)
    {
        if(busy)return;
        if(paused){Status("已暫停。");return;}
        if(grant==null){Status("請先在本機登入 Google。");return;}
        if(cfg==null){Status("Google 已連結。請到 MedAtlas 首頁配對並核准教材範圍。");return;}
        var active=cfg;
        busy=true;
        scan=CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        scan.CancelAfter(TimeSpan.FromMinutes(45));
        var ct=scan.Token;
        Status("正在讀取 Drive 清冊，完整掃描成功後才送到網站。");
        string result="已暫停。";string? failure=null;
        try {
            var token=await Token(ct);
            var summary=await Task.Run(async ()=>{
                using var db=new SyncDatabase(DbPath);
                var info=await google.Update(db,active,token,ct,force);
                if(active.Prepare){
                    var current=GoogleCatalog.Current(db,active);
                    var prepared=await google.Prepare(cache,active,info,current.Values,token,Extractor.Extract,ct);
                    var choice=Read<LocalChoice>("local");
                    if(choice!=null && choice.Scope==active.Scope && choice.Generation==active.Generation)
                        prepared=await GoogleCatalog.AddLocal(prepared,choice.Folder,cache,Extractor.Extract,ct);
                    ct.ThrowIfCancellationRequested();
                    shelf=prepared;
                }
                return info;
            },ct);
            state=state with {LastSyncAt=DateTimeOffset.UtcNow.ToString("O"),TotalIndexedMaterials=summary.Total};
            result=$"{DateTime.Now:g}   清冊 {summary.Total} 筆，未展開捷徑 {summary.Pending} 個。";
            if(shelf is {} h)result+=$" 本機 {h.Rows.Length}，沿用 {h.Reused}，略過 {h.Skipped}，失敗 {h.Failed}。";
        }
        catch(DirectoryNotFoundException){
            paused=true;
            try{store.SetSecret("paused","yes");}catch{}
            failure="根目錄或捷徑的權限已變更。請核對範圍後繼續。";
        }
        catch(UnauthorizedAccessException){
            paused=true;
            try{store.SetSecret("paused","yes");}catch{}
            failure="授權失效或帳號不符。請重新登入並繼續同步。";
        }
        catch(OperationCanceledException) when(paused||stop.IsCancellationRequested){}
        catch {failure="更新失敗，保留上次清冊。請確認網路與根目錄權限，稍後自動重試。";}
        finally {
            busy=false;scan.Dispose();scan=null;
            if(!stop.IsCancellationRequested)Status(failure??(paused?"已暫停。":result),failure);
        }
    }
}