import pypdf

reader = pypdf.PdfReader('scratch/retained.pdf')
print('retained.pdf pages:', len(reader.pages))
for i in range(min(2, len(reader.pages))):
    print(f'--- PAGE {i+1} ---')
    print(reader.pages[i].extract_text()[:2000])
