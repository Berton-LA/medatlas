using System.IO.Compression;
using System.Text;
using MedAtlas.WindowsSync.Core;
namespace MedAtlas.WindowsSync.App;

// Isolated download check. No browser, Google account, user settings or startup changes.
internal static class LibrarySmoke
{
    public static async Task<int> Run(){
        var d=Directory.CreateTempSubdirectory("ma-isolated-").FullName;
        var root=Directory.CreateDirectory(Path.Combine(d,"root")).FullName;
        var cache=Path.Combine(d,"cache");
        var empty=new ShelfSnapshot("test",1,[],0,0,0);
        async Task<ShelfSnapshot> Check()=>await GoogleCatalog.AddLocal(empty,root,cache,Extractor.Extract,default);
        if((await Check()).Rows.Length!=0)return 1;
        var course=Directory.CreateDirectory(Path.Combine(root,"lab")).FullName;
        using(var zip=ZipFile.Open(Path.Combine(course,"lecture.docx"),ZipArchiveMode.Create)){
            using var doc=new StreamWriter(zip.CreateEntry("word/document.xml").Open());
            doc.Write("<w:document xmlns:w='urn:test'><w:p><w:t>synthetic</w:t></w:p></w:document>");
        }
        using(var zip=ZipFile.Open(Path.Combine(course,"lecture.pptx"),ZipArchiveMode.Create)){
            void Put(string path,string text){using var w=new StreamWriter(zip.CreateEntry(path).Open());w.Write(text);}
            Put("ppt/presentation.xml","<p xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'><sldId r:id='r7'/></p>");
            Put("ppt/_rels/presentation.xml.rels","<r><Relationship Id='r7' Target='/ppt/slides/slide2.xml'/></r>");
            Put("ppt/slides/slide2.xml","<slide><p><t>example</t></p></slide>");
        }
        using(var image=new Bitmap(160,120)){
            using var g=Graphics.FromImage(image);
            g.Clear(Color.Lavender);
            image.Save(Path.Combine(course,"slide.png"),System.Drawing.Imaging.ImageFormat.Png);
        }
        var pdf=new StringBuilder("%PDF-1.4\n");
        var objects=new[]{"<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>"};
        var xref="xref\n0 4\n0000000000 65535 f \n";
        for(int i=0;i<objects.Length;i++){xref+=$"{pdf.Length:D10} 00000 n \n";pdf.Append($"{i+1} 0 obj\n{objects[i]}\nendobj\n");}
        var start=pdf.Length;
        pdf.Append(xref+$"trailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n{start}\n%%EOF\n");
        File.WriteAllText(Path.Combine(course,"a.pdf"),pdf.ToString(),Encoding.ASCII);
        File.WriteAllText(Path.Combine(course,"bad.docx"),"broken");
        var initial=await Check();
        if(initial.Rows.Length!=4||initial.Failed!=1)return 10+initial.Rows.Length;
        if((await Check()).Reused!=4)return 20;
        if(!initial.Rows.All(r=>GoogleCatalog.Part(cache,initial,"test",1,"file",r.Handle)!=null))return 21;
        return 0;
    }
}
