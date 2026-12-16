using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MedAtlas.WindowsSync.Core;

public sealed record DriveGrant(string ClientId, string ClientSecret, string RefreshToken, string AccountKey);
public sealed record DriveBoundary(string AccountKey, string RootFolderId, string[] ApprovedFolders,
    string? ResourceKey, long Generation, bool Prepare=false)
{
    public string Scope => AccountKey + "::" + RootFolderId;
    public bool Valid() => AccountKey is not null && AccountKey.StartsWith("acct_") && AccountKey.Length > 5 &&
        GoogleCatalog.ValidId(RootFolderId) && (ResourceKey == null || GoogleCatalog.ValidId(ResourceKey)) &&
        ApprovedFolders != null && ApprovedFolders.Length <= 250 && ApprovedFolders.All(GoogleCatalog.ValidId);
}
public sealed record CatalogSnapshot(Dictionary<string, DeltaEvent> Items, int PendingShortcuts, string[]? FolderIds=null, Dictionary<string,string[]>? Paths=null, Dictionary<string,string>? Keys=null);
public sealed record ChangeState(string? Token, DateTimeOffset LastFull, string[] FolderIds, int Total, int Pending, Dictionary<string,string[]>? Paths=null,Dictionary<string,string>? Keys=null);
public sealed partial class GoogleCatalog(HttpClient http)
{
    const string Folder = "application/vnd.google-apps.folder";
    const string Shortcut = "application/vnd.google-apps.shortcut";
    public const string Scope = "https://www.googleapis.com/auth/drive.readonly";
    public static bool ValidId(string? id) => id is {Length: >0 and <=256} && Regex.IsMatch(id, @"\A[A-Za-z0-9_-]+\z");
    static string? Text(JsonElement e,string key) => e.TryGetProperty(key,out var v) && v.ValueKind==JsonValueKind.String ? v.GetString() : null;
    public async Task<(string Access,string? Refresh)> Exchange(Dictionary<string,string> fields,CancellationToken ct)
    {
        using var response=await http.PostAsync("https://oauth2.googleapis.com/token",new FormUrlEncodedContent(fields),ct);
        if ((int)response.StatusCode is 400 or 401) throw new UnauthorizedAccessException();
        response.EnsureSuccessStatusCode();
        using var doc=JsonDocument.Parse(await response.Content.ReadAsStreamAsync(ct));
        var data=doc.RootElement;
        if (Text(data,"scope") is string scope && scope.Trim()!=Scope) throw new UnauthorizedAccessException();
        var token=Text(data,"access_token");
        if(string.IsNullOrWhiteSpace(token)) throw new UnauthorizedAccessException();
        return (token,Text(data,"refresh_token"));
    }
    async Task<JsonElement> Get(string url,string token,string? id,string? key,CancellationToken ct)
    {
        for(int attempt=0;;attempt++)
        {
            using var req=new HttpRequestMessage(HttpMethod.Get,"https://www.googleapis.com/drive/v3/"+url);
            req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
            if(ValidId(id)&&ValidId(key)) req.Headers.Add("X-Goog-Drive-Resource-Keys",id+"/"+key);
            using var res=await http.SendAsync(req,ct);
            if((int)res.StatusCode==401)throw new UnauthorizedAccessException();
            var limited=(int)res.StatusCode==403 && (await res.Content.ReadAsStringAsync(ct)).Contains("rateLimit",StringComparison.OrdinalIgnoreCase);
            if(((int)res.StatusCode==403&&!limited) || (int)res.StatusCode==404)throw new DirectoryNotFoundException("請核對來源權限");
            if(attempt<3 && (limited || (int)res.StatusCode==429 || (int)res.StatusCode>=500))
            {
                var wait=res.Headers.RetryAfter?.Delta ?? (res.Headers.RetryAfter?.Date-DateTimeOffset.UtcNow)
                    ?? TimeSpan.FromSeconds((1<<attempt)+Random.Shared.NextDouble());
                if(wait.TotalMinutes>2) throw new HttpRequestException();
                await Task.Delay(wait.TotalSeconds>0? wait:TimeSpan.FromSeconds(1),ct);
                continue;
            }
            res.EnsureSuccessStatusCode();
            using var doc=JsonDocument.Parse(await res.Content.ReadAsStreamAsync(ct));
            return doc.RootElement.Clone();
        }
    }
    public async Task<string> Identity(string token,CancellationToken ct, string? expectedEmail=null)
    {
        var u=await Get("about?fields=user(permissionId,emailAddress)",token,null,null,ct);
        if(expectedEmail!=null && !string.Equals(expectedEmail,Text(u.GetProperty("user"),"emailAddress"),StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException();
        var id=Text(u.GetProperty("user"),"permissionId");
        if (!ValidId(id)) throw new UnauthorizedAccessException();
        return "acct_"+id;
    }
    public async Task<string> CheckRoot(DriveBoundary cfg,string token,CancellationToken ct)
    {
        if(!cfg.Valid()||await Identity(token,ct)!=cfg.AccountKey)throw new UnauthorizedAccessException();
        var f=await Get($"files/{cfg.RootFolderId}?supportsAllDrives=true&fields=id,name,mimeType,trashed",token,cfg.RootFolderId,cfg.ResourceKey,ct);
        if(Text(f,"id")!=cfg.RootFolderId || Text(f,"mimeType")!=Folder || !f.TryGetProperty("trashed",out var t) || t.ValueKind!=JsonValueKind.False)
            throw new InvalidOperationException();
        return Text(f,"name")??"教材";
    }
    public async Task<CatalogSnapshot> Scan(DriveBoundary cfg,string token,CancellationToken ct)
    {
        var rootName=await CheckRoot(cfg,token,ct);
        var queue=new Queue<(string Id,string Path,string? Key)>();
        queue.Enqueue((cfg.RootFolderId,rootName,cfg.ResourceKey));
        var seen=new HashSet<string>();
        var pending=new HashSet<string>();
        var locations=new Dictionary<string,string>();
        var aliases=new List<(string Id,string Target,string Path,bool Folder)>();
        var keys=new Dictionary<string,string>();
        var paths=new Dictionary<string,HashSet<string>>();
        var items=new Dictionary<string,DeltaEvent>();
        var now=DateTimeOffset.UtcNow.ToString("O");
        var batch=Guid.NewGuid().ToString("N");
        int pages=0;
        while(queue.TryDequeue(out var folder))
        {
            if(!seen.Add(folder.Id)) continue;
            locations[folder.Id]=folder.Path;
            string? next=null;
            var tokens=new HashSet<string>();
            do {
                ct.ThrowIfCancellationRequested();
                if(++pages>5000)throw new InvalidOperationException("超過單次清冊安全上限");
                var q=Uri.EscapeDataString($"'{folder.Id}' in parents and trashed=false");
                var url=$"files?q={q}&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=1000&fields=nextPageToken,incompleteSearch,files(id,name,mimeType,version,size,sha256Checksum,resourceKey,capabilities(canDownload),shortcutDetails(targetId,targetMimeType,targetResourceKey))";
                if(next!=null)url+="&pageToken="+Uri.EscapeDataString(next);
                var data=await Get(url,token,folder.Id,folder.Key,ct);
                if(data.TryGetProperty("incompleteSearch",out var partial) && partial.GetBoolean())throw new InvalidOperationException("搜尋不完整");
                foreach(var file in data.GetProperty("files").EnumerateArray())
                {
                    var id=Text(file,"id")??"";
                    if(!ValidId(id)) throw new InvalidOperationException();
                    var name=Text(file,"name")??throw new InvalidOperationException();
                    var mime=Text(file,"mimeType")??throw new InvalidOperationException();
                    if(mime==Shortcut)
                    {
                        if(file.TryGetProperty("shortcutDetails",out var details) && Text(details,"targetId") is string target &&
                           ValidId(target)){
                            var sub=Text(details,"targetMimeType")==Folder;
                            aliases.Add((id,target,folder.Path+"/"+name,sub));
                            if(sub && cfg.ApprovedFolders.Contains(target))
                                queue.Enqueue((target,folder.Path+"/"+name,Text(details,"targetResourceKey")));
                        }
                        else pending.Add(id);
                        continue;
                    }
                    if(mime==Folder) {queue.Enqueue((id,folder.Path+"/"+name,Text(file,"resourceKey")));continue;}
                    if(!paths.ContainsKey(id))paths[id]=new();
                    paths[id].Add(folder.Path+"/"+name);
                    if(Text(file,"resourceKey") is string k && ValidId(k))keys[id]=k;
                    if(items.ContainsKey(id))continue;
                    var course=CourseClassifier.Classify(folder.Path,name);
                    bool can=file.TryGetProperty("capabilities",out var caps) && caps.TryGetProperty("canDownload",out var ok) && ok.ValueKind==JsonValueKind.True;
                    long.TryParse(Text(file,"size"),out var size);
                    items[id]=new(1,cfg.Scope,cfg.Generation,batch,0,"0","upsert",id,id,Text(file,"version")??"",
                        Text(file,"sha256Checksum")??"",folder.Path,name,mime,course.PrimaryCourseId,course.CourseIds,course.CourseLabel,
                        course.IsLab,can,size,now);
                }
                next=Text(data,"nextPageToken");
                if(next!=null && !tokens.Add(next))throw new InvalidOperationException("重複續頁");
                if(http.BaseAddress==null)await Task.Delay(150,ct);
            }while(next!=null);
        }
        // Resolve aliases only to reachable targets, without traversing the alias graph again.
        foreach(var a in aliases){
            if(a.Folder && a.Target==cfg.RootFolderId)continue;
            if(!a.Folder && paths.TryGetValue(a.Target,out var refs)) refs.Add(a.Path);
            else if(a.Folder && locations.TryGetValue(a.Target,out var dir)){
                foreach(var e in items.Values.Where(x=>x.SourcePath==dir||x.SourcePath.StartsWith(dir+"/",StringComparison.Ordinal)))
                    paths[e.MaterialId].Add(a.Path+e.SourcePath.Substring(dir.Length)+"/"+e.FileName);
            }else pending.Add(a.Id);
        }
        return new(items,pending.Count,seen.ToArray(),paths.ToDictionary(x=>x.Key,x=>x.Value.Order().ToArray()),keys);
    }

    // Only IDs and parent IDs are read from the change feed. No unrelated entries are stored.
    // Daily full reconciliation also covers shared drives not present in the account feed.
    public async Task<ChangeState> Update(SyncDatabase db,DriveBoundary cfg,string token,CancellationToken ct,bool force=false)
    {
        var raw=db.ReadDriveState(cfg);
        var prev=raw==null?null:JsonSerializer.Deserialize<ChangeState>(raw);
        if(!force && prev?.Token!=null && prev.Paths!=null && DateTimeOffset.UtcNow-prev.LastFull<TimeSpan.FromHours(24))
        {
            await CheckRoot(cfg,token,ct);
            if(prev.Token==null)return prev;
            var tracked=prev.FolderIds.ToHashSet();
            foreach(var id in Current(db,cfg).Keys)tracked.Add(id);
            string? cursor=prev.Token;
            try {
                for(int i=0;i<30 && cursor!=null;i++)
                {
                    var feed=await Get("changes?includeItemsFromAllDrives=true&supportsAllDrives=true&pageSize=1000&fields=nextPageToken,newStartPageToken,changes(fileId,file(parents))&pageToken="+Uri.EscapeDataString(cursor),token,null,null,ct);
                    var relevant=feed.GetProperty("changes").EnumerateArray().Any(e=>
                        tracked.Contains(Text(e,"fileId")??"") ||
                        (e.TryGetProperty("file",out var f)&& f.ValueKind==JsonValueKind.Object &&
                         f.TryGetProperty("parents",out var p)&&p.EnumerateArray().Any(x=>tracked.Contains(x.GetString()??""))));
                    if(relevant)break;
                    cursor=Text(feed,"nextPageToken");
                    if(cursor==null && Text(feed,"newStartPageToken") is string next){
                        var idle=prev with { Token=next };
                        ct.ThrowIfCancellationRequested();
                        db.CommitDeltaBatch(cfg.Scope,cfg.AccountKey,cfg.RootFolderId,cfg.Generation,JsonSerializer.Serialize(idle),[]);
                        return idle;
                    }
                }
            }
            catch(HttpRequestException ex) when((int?)ex.StatusCode is 400 or 410){}
            catch(DirectoryNotFoundException){}
        }
        if(await Identity(token,ct)!=cfg.AccountKey)throw new UnauthorizedAccessException();
        string? start=null;
        try{start=Text(await Get("changes/startPageToken?supportsAllDrives=true",token,null,null,ct),"startPageToken");}
        catch(DirectoryNotFoundException){} // periodic fallback
        var snap=await Scan(cfg,token,ct);
        var state=new ChangeState(start,DateTimeOffset.UtcNow,snap.FolderIds??[],snap.Items.Count,snap.PendingShortcuts,snap.Paths,snap.Keys);
        ct.ThrowIfCancellationRequested();
        Save(db,cfg,snap,JsonSerializer.Serialize(state));
        return state;
    }
    public static Dictionary<string,DeltaEvent> Current(SyncDatabase db,DriveBoundary cfg)
    {
        var previous=new Dictionary<string,DeltaEvent>();
        long cursor=0;
        while(true){
            var page=db.ReadDeltaPage(cfg.Scope,cfg.Generation,cursor,500);
            foreach(var e in page.Events)
            {
                if(e.Op=="upsert")previous[e.MaterialId]=e;
                else previous.Remove(e.MaterialId);
                cursor=e.Sequence;
            }
            if(!page.HasMore)break;
        }
        return previous;
    }
    public static int Save(SyncDatabase db,DriveBoundary cfg,CatalogSnapshot scan,string? driveState=null)
    {
        var previous=Current(db,cfg);
        var delta=new List<DeltaEvent>();
        foreach(var (id,e) in scan.Items)
        {
            if(!previous.Remove(id,out var old)|| (old.Version,old.FileName,old.SourcePath,old.CanDownload,old.MimeType,old.SizeBytes,old.Sha256)
              != (e.Version,e.FileName,e.SourcePath,e.CanDownload,e.MimeType,e.SizeBytes,e.Sha256))delta.Add(e);
        }
        var batch=Guid.NewGuid().ToString("N");
        foreach(var old in previous.Values)
            delta.Add(old with { Op="disable",BatchId=batch,CreatedAt=DateTimeOffset.UtcNow.ToString("O") });
        db.CommitDeltaBatch(cfg.Scope,cfg.AccountKey,cfg.RootFolderId,cfg.Generation,driveState,delta);
        return delta.Count;
    }
}
