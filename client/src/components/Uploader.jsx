import { useEffect, useRef, useState } from 'react';

function Uploader({ onUploaded, currentTitle, currentChars }) {
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState('');
  const [error, setError] = useState('');
  const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  async function handleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = ''; // Allow retrying the same file after an error.
    if (!file || request.current) return;
    setError('');
    if (!/\.(pdf|txt|md|markdown)$/i.test(file.name)) {
      setError('Choose a PDF, TXT or Markdown file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('File is too large. Maximum size is 5 MB.');
      return;
    }
    if (!file.size) {
      setError('This file is empty. Choose a file containing text.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/upload', {
        method: 'POST', credentials: 'include', body: form, signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not upload your document.');
      if (!Number.isInteger(data.id) || typeof data.title !== 'string' || !Number.isInteger(data.chars)) {
        throw new Error('The server returned an invalid upload response. Please try again.');
      }
      if (!controller.signal.aborted) {
        setLoaded(`Loaded "${data.title}" (${data.chars.toLocaleString()} characters).`);
        onUploaded(data.id, data.title, data.chars);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof TypeError || failure instanceof SyntaxError
        ? 'Network problem. Check the server and try again.' : failure.message);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  const currentLabel = Number.isInteger(currentChars)
    ? `Loaded "${currentTitle}" (${currentChars.toLocaleString()} characters).`
    : currentTitle ? `Current document: ${currentTitle}` : 'No document loaded yet.';
  return (
    <div className="card uploader" aria-busy={loading}>
      <h3>Upload your study material</h3>
      <p id="upload-help">PDF, TXT or Markdown, up to 5 MB. PDFs must contain selectable text.</p>
      <label className="upload-button" htmlFor="document-file">Choose a document
      <input className="visually-hidden" id="document-file" type="file" accept=".pdf,.txt,.md,.markdown"
        aria-describedby="upload-help" disabled={loading} onChange={handleFile} />
      </label>
      <p role="status">{loading ? 'Reading your file...' : loaded || currentLabel}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export default Uploader;
