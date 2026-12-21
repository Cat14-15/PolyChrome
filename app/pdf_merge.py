import sys
import pymupdf

target, *sources = sys.argv[1:]
with pymupdf.open() as result:
    for source in sources:
        with pymupdf.open(source) as doc:
            if not doc.is_pdf or doc.needs_pass or not doc.page_count:
                raise ValueError("Expected an unlocked PDF")
            result.insert_pdf(doc)
    result.save(target)
    pages = result.page_count

with pymupdf.open(target) as check:
    if check.page_count != pages:
        raise ValueError("Page count mismatch")
print(pages)
