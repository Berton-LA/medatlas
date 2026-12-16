using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;
using Windows.Storage.Streams;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Data.Pdf;

namespace MedAtlas.WindowsSync.App;
internal static class Extractor
{
    static string Clip(string text)=>text[..Math.Min(18000,text.Length)];
    static XDocument Read(ZipArchiveEntry e){
        using var s=e.Open();
        using var r=XmlReader.Create(s,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=8000000});
        return XDocument.Load(r);
    }
    static string[] Office(byte[] bytes,bool slides){
        using var archive=new ZipArchive(new MemoryStream(bytes));
        if(archive.Entries.Count>5000||archive.Entries.Sum(e=>e.Length)>256*1024*1024||
            archive.Entries.Any(e=>e.FullName.Contains("..")||e.FullName.Contains('\\')||e.FullName.StartsWith('/')))throw new InvalidDataException();
        string TextOf(XElement p)=>string.Concat(p.Descendants().Where(n=>n.Name.LocalName=="t").Select(n=>n.Value));
        var pages=new List<string>();
        if(!slides){
            var word=Read(archive.GetEntry("word/document.xml")??throw new InvalidDataException());
            pages.AddRange(word.Descendants().Where(e=>e.Name.LocalName=="p").Take(4000).Select(p=>Clip(TextOf(p))));
        }else{
            var doc=Read(archive.GetEntry("ppt/presentation.xml")??throw new InvalidDataException());
            var rel=Read(archive.GetEntry("ppt/_rels/presentation.xml.rels")??throw new InvalidDataException());
            var map=rel.Descendants().Where(n=>n.Name.LocalName=="Relationship"&&(string?)n.Attribute("TargetMode")!="External")
                .ToDictionary(e=>(string)e.Attribute("Id")!,e=>(string)e.Attribute("Target")!);
            XNamespace r="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
            var ordered=doc.Descendants().Where(n=>n.Name.LocalName=="sldId").Take(601).ToArray();
            if(ordered.Length is <1 or >600)throw new InvalidDataException();
            foreach(var slide in ordered){
                var target=map[(string)slide.Attribute(r+"id")!];
                if(target.StartsWith("/ppt/",StringComparison.Ordinal))target=target[5..];
                if(!System.Text.RegularExpressions.Regex.IsMatch(target,@"\Aslides/slide[0-9]+\.xml\z"))throw new InvalidDataException();
                var xml=Read(archive.GetEntry("ppt/"+target)??throw new InvalidDataException());
                pages.Add(Clip(string.Join("\n",xml.Descendants().Where(x=>x.Name.LocalName=="p").Select(TextOf))));
            }
        }
        return pages.ToArray();
    }
    static async Task<string> Recognize(IRandomAccessStream stream){
        stream.Seek(0);
        var decoder=await BitmapDecoder.CreateAsync(stream);
        if((long)decoder.PixelWidth*decoder.PixelHeight>40000000)throw new InvalidDataException();
        try{
            using var map=await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8,BitmapAlphaMode.Premultiplied);
            var engine=OcrEngine.TryCreateFromUserProfileLanguages();
            return engine==null?"":Clip((await engine.RecognizeAsync(map)).Text);
        }catch{return "";}
    }
    public static async Task<string[]> Extract(string mime,byte[] bytes,CancellationToken ct){
        if(mime.StartsWith("application/vnd."))return Office(bytes,mime.Contains("presentationml"));
        using var stream=new InMemoryRandomAccessStream();
        using(var writer=new DataWriter(stream)){writer.WriteBytes(bytes);await writer.StoreAsync();writer.DetachStream();}
        stream.Seek(0);
        if(mime!="application/pdf")return [await Recognize(stream)];
        using var doc=UglyToad.PdfPig.PdfDocument.Open(bytes);
        if(doc.NumberOfPages>600)throw new InvalidDataException();
        PdfDocument? render=null;
        var pages=new List<string>();
        for(int i=1;i<=doc.NumberOfPages;i++){
            ct.ThrowIfCancellationRequested();
            var pageText=doc.GetPage(i);
            // Page.Text concatenates adjacent text runs even across lines.
            // Keep layout boundaries so a preceding word cannot hide a medical term.
            string text;
            try{
                text=Clip(UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor.ContentOrderTextExtractor.GetText(pageText,true));
                if(string.IsNullOrWhiteSpace(text))text=Clip(pageText.Text);
            }catch(InvalidOperationException){text=Clip(pageText.Text);}
            if(text.Trim().Length<12){
                try{
                    render??=await PdfDocument.LoadFromStreamAsync(stream);
                    using var page=render.GetPage((uint)i-1);
                    if(page.Size.Width>0&&page.Size.Height/page.Size.Width<3){
                        using var image=new InMemoryRandomAccessStream();
                        await page.RenderToStreamAsync(image,new PdfPageRenderOptions{DestinationWidth=1280});
                        text+="\n"+await Recognize(image);
                    }
                }catch{/* retain original page */}
            }
            pages.Add(text);
        }
        return pages.ToArray();
    }
}
