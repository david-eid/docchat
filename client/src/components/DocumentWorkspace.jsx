import { useEffect, useState } from 'react';
import Uploader from './Uploader';
import Chat from './Chat';

// App keys this workspace by user ID, so another login never sees stale private state.
export default function DocumentWorkspace() {
  const [documents, setDocuments] = useState([]);
  const [documentId, setDocumentId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      try {
        const response = await fetch('/api/documents', { credentials: 'include', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not restore your documents.');
        if (!Array.isArray(data.documents)) throw new Error('Invalid document list. Please try again.');
        if (!controller.signal.aborted) {
          setDocuments(data.documents);
          setDocumentId(data.documents[0]?.id ?? null);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    restore();
    return () => controller.abort();
  }, [attempt]);

  const current = documents.find((doc) => doc.id === documentId);
  function uploaded(id, title, chars) {
    setDocuments((previous) => [{ id, title, chars }, ...previous]);
    setDocumentId(id);
  }
  return (
    <div className="document-workspace">
      {loading ? <p role="status">Restoring your documents...</p> : error ? (
        <div className="card">
          <p className="error" role="alert">{error}</p>
          <button onClick={() => { setError(''); setLoading(true); setAttempt((value) => value + 1); }}>Retry documents</button>
        </div>
      ) : (
        <>
          <Uploader key={`uploader-${documentId ?? 'empty'}`} onUploaded={uploaded} currentTitle={current?.title} currentChars={current?.chars} />
          {documents.length > 0 && (
            <div className="document-selector">
              <label htmlFor="active-document">Your saved documents</label>
              <select id="active-document" value={documentId ?? ''} onChange={(event) => setDocumentId(Number(event.target.value))}>
                {documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
              </select>
            </div>
          )}
          <Chat key={`chat-${documentId ?? 'empty'}`} documentId={documentId} documentTitle={current?.title} />
        </>
      )}
    </div>
  );
}
