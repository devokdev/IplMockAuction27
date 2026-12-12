$word = New-Object -ComObject Word.Application;
$doc = $word.Documents.Open('C:\Users\karta\Desktop\iplauction\IPL_2026_Players_List.docx');
$doc.SaveAs('C:\Users\karta\Desktop\iplauction\scratch\players_list.txt', 2);
$word.Quit();
