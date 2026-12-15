-- Allegati: si accettano anche i file Word (.doc e .docx), oltre a PDF, JPG e PNG. Limite 10 MB invariato.
update storage.buckets
set allowed_mime_types = array[
  'application/pdf', 'image/jpeg', 'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]
where id = 'receipts';
