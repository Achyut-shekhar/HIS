// Hands text to the browser as a file download (a CSV the user asked for).
// The text lives only in this call: nothing is kept in the browser's storage.
export function saveTextFile(filename, text, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
