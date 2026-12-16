using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MedAtlas.WindowsSync.Core;
public record ShelfEntry(string Id,string Version,string Handle,string Hash,string Mime,string[] Paths);
public record ShelfSnapshot(string Scope,long Generation,ShelfEntry[] Rows,int Failed,int Skipped,int Reused){
    public int IndexFormat => 2;
}
public sealed partial class GoogleCatalog
{
    const int Limit=48*1024*1024;
    static string Digest(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    public static string Key(DriveBoundary cfg,DeltaEvent e)=>Digest(Encoding.UTF8.GetBytes(
        $"{cfg.Scope}|{cfg.Generation}|{e.MaterialId}|{e.Version}|{e.Sha256}"));

    async Task Validate(DeltaEvent e,string? key,string access,HashSet<string> folders,CancellationToken ct)
    {
        var id=e.MaterialId;
        var f=await Get($"files/{id}?supportsAllDrives=true&fields=id,version,mimeType,trashed,parents,sha256Checksum,capabilities(canDownload)",
            access,id,key,ct);
        if(Text(f,"id")!=id || Text(f,"version")!=e.Version || Text(f,"mimeType")!=e.MimeType ||
           f.GetProperty("trashed").ValueKind!=JsonValueKind.False ||
           f.GetProperty("capabilities").GetProperty("canDownload").ValueKind!=JsonValueKind.True ||
           !f.GetProperty("parents").EnumerateArray().Any(p=>folders.Contains(p.GetString()??"")) ||
           (Text(f,"sha256Checksum")??"")!=e.Sha256)throw new InvalidDataException();
    }
    public async Task<ShelfSnapshot> Prepare(string dir,DriveBoundary cfg,ChangeState state,IEnumerable<DeltaEvent> events,
        string token,Func<string,byte[],CancellationToken,Task<string[]>> extract,CancellationToken ct)
    {
        if(!cfg.Prepare || !cfg.Valid())throw new UnauthorizedAccessException();
        var rows=new List<ShelfEntry>();
        int failed=0,skipped=0,reused=0;
        Directory.CreateDirectory(dir);
        var folders=state.FolderIds.ToHashSet();
        int downloaded=0;
        foreach(var e in events.OrderByDescending(e=>e.CreatedAt)){
            ct.ThrowIfCancellationRequested();
            var id=e.MaterialId;
            var export=e.MimeType is "application/vnd.google-apps.document" or "application/vnd.google-apps.presentation" or "application/vnd.google-apps.spreadsheet";
            if(!e.CanDownload||e.Op!="upsert"||!ValidId(id)||e.Scope!=cfg.Scope||e.Generation!=cfg.Generation||
               string.IsNullOrEmpty(e.Version)||e.SizeBytes>Limit||
               !(export||e.MimeType is "application/pdf" or "image/jpeg" or "image/png" or "image/webp" or
                "application/vnd.openxmlformats-officedocument.presentationml.presentation" or
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document")){
                skipped++;continue;
            }
            string handle=Key(cfg,e),mime=export?"application/pdf":e.MimeType;
            var locator=Path.Combine(dir,handle+".ref");
            var paths=state.Paths?.GetValueOrDefault(id)??[e.SourcePath+"/"+e.FileName];
            var resource=state.Keys?.GetValueOrDefault(id);
            try{
                string? hash=File.Exists(locator)?File.ReadAllText(locator):null;
                if(hash is {Length:64} && hash.All(char.IsAsciiHexDigit) &&
                    File.Exists(Path.Combine(dir,hash+".bin")) && (e.Sha256==""||hash.Equals(e.Sha256,StringComparison.OrdinalIgnoreCase))){
                    var layout=Path.Combine(dir,hash+".layout2.json");
                    if(!File.Exists(layout)){
                        var original=Path.Combine(dir,hash+".bin");
                        if(new FileInfo(original).Length is >0 and <=Limit){
                            var cached=await File.ReadAllBytesAsync(original,ct);
                            if(Digest(cached)==hash){
                                var rebuilt=await extract(mime,cached,ct).WaitAsync(TimeSpan.FromMinutes(2),ct);
                                Atomic(layout,JsonSerializer.SerializeToUtf8Bytes(rebuilt));
                            }
                        }
                    }
                    if(File.Exists(layout)){
                        reused++;rows.Add(new(id,e.Version,handle,hash,mime,paths));continue;
                    }
                }
                if(downloaded>=60 || new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))!).AvailableFreeSpace<1024L*1024*1024){skipped++;continue;}
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromMinutes(2));
                var t=timeout.Token;
                await Validate(e,resource,token,folders,t);
                var query=export?"export?mimeType=application%2Fpdf":"?alt=media&supportsAllDrives=true";
                using var req=new HttpRequestMessage(HttpMethod.Get,"https://www.googleapis.com/drive/v3/files/"+id+(export?"/":"")+query);
                req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",token);
                if(ValidId(resource))req.Headers.Add("X-Goog-Drive-Resource-Keys",id+"/"+resource);
                downloaded++;
                using var res=await http.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,t);
                if((int)res.StatusCode==401)throw new UnauthorizedAccessException();
                if((int)res.StatusCode is 429 or >=500)throw new HttpRequestException("retry",null,res.StatusCode);
                res.EnsureSuccessStatusCode();
                if(res.Content.Headers.ContentLength>Limit)throw new InvalidDataException();
                await using var stream=await res.Content.ReadAsStreamAsync(t);
                using var mem=new MemoryStream();
                var buf=new byte[65536];
                int n;
                while((n=await stream.ReadAsync(buf,t))>0){
                    if(mem.Length+n>Limit)throw new InvalidDataException();
                    mem.Write(buf,0,n);
                }
                byte[] bytes=mem.ToArray();
                hash=Digest(bytes);
                if(bytes.Length==0||(!export && e.SizeBytes>0 && bytes.Length!=e.SizeBytes)||
                   (e.Sha256!=""&&!e.Sha256.Equals(hash,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException();
                var index=Path.Combine(dir,hash+".layout2.json");
                var pages=File.Exists(index)?null:await extract(mime,bytes,t).WaitAsync(t);
                await Validate(e,resource,token,folders,t);
                t.ThrowIfCancellationRequested();
                Atomic(Path.Combine(dir,hash+".bin"),bytes);
                if(pages!=null)Atomic(index,JsonSerializer.SerializeToUtf8Bytes(pages));
                Atomic(locator,Encoding.ASCII.GetBytes(hash));
                rows.Add(new(id,e.Version,handle,hash,mime,paths));
            }
            catch(UnauthorizedAccessException){throw;}
            catch(HttpRequestException ex) when((int?)ex.StatusCode is 429 or >=500){throw;}
            catch(Exception) when(!ct.IsCancellationRequested){failed++;}
        }
        ct.ThrowIfCancellationRequested();
        return new(cfg.Scope,cfg.Generation,rows.ToArray(),failed,skipped,reused);
    }
    static void Atomic(string path,byte[] bytes){
        var tmp=path+".tmp";
        try{File.WriteAllBytes(tmp,bytes);File.Move(tmp,path,true);}
        finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    public static object? Part(string dir,ShelfSnapshot? snapshot,string scope,long gen,string part,string? handle){
        if(snapshot==null||snapshot.Scope!=scope||snapshot.Generation!=gen)return null;
        if(part=="list")return snapshot;
        var row=snapshot.Rows.FirstOrDefault(r=>r.Handle==handle);
        if(row==null||row.Hash.Length!=64||!row.Hash.All(char.IsAsciiHexDigit))return null;
        var path=Path.Combine(dir,row.Hash);
        if(part=="index")return new {row.Hash,pages=JsonSerializer.Deserialize<string[]>(File.ReadAllBytes(path+".layout2.json"))};
        if(part!="file")return null;
        var bytes=File.ReadAllBytes(path+".bin");
        return Digest(bytes)==row.Hash?new {row.Hash,bytes}:null;
    }
}
