import { useEffect, useRef, useState } from 'react';

function Chat({ documentId, documentTitle }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(Boolean(documentId));
  const [historyError, setHistoryError] = useState('');
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const request = useRef(null);
  const log = useRef(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!documentId) return;
    const controller = new AbortController();
    async function restore() {
      try {
        const response = await fetch(`/api/history?documentId=${documentId}`, { credentials: 'include', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load conversation history.');
        if (!Array.isArray(data.history)) throw new Error('Invalid history response. Please try again.');
        if (!controller.signal.aborted) setMessages(data.history);
      } catch (failure) {
        if (!controller.signal.aborted) setHistoryError(failure.message);
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    restore();
    return () => controller.abort();
  }, [documentId, historyAttempt]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, loading]);

  async function send(event) {
    event.preventDefault();
    const text = input.trim();
    if (!text || request.current || historyLoading || historyError) return;
    if (!documentId) {
      setError('Upload a document first.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    setMessages((previous) => [...previous, { role: 'user', text, pending: true }]);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', credentials: 'include', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, documentId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'DocChat is unavailable right now.');
      if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('No answer received. Please try again.');
      if (!controller.signal.aborted) {
        setMessages((previous) => [...previous.map((turn) => ({ ...turn, pending: false })), { role: 'bot', text: data.reply }]);
        setInput('');
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setMessages((previous) => previous.filter((turn) => !turn.pending));
        setError(failure instanceof TypeError || failure instanceof SyntaxError
          ? 'Network problem. Check the server and try again. Refresh history before retrying if the answer may already have been saved.' : failure.message);
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <section className="card chat" aria-label="Document chat">
      <h3>Ask about your document</h3>
      {documentTitle && <p className="document-title">{documentTitle}</p>}
      {!documentId && <p>Upload a document to start chatting.</p>}
      {historyLoading && <p role="status">Loading saved conversation...</p>}
      {historyError && <div><p className="error" role="alert">{historyError}</p><button onClick={() => {
        setHistoryError(''); setHistoryLoading(true); setHistoryAttempt((value) => value + 1);
      }}>Retry history</button></div>}
      <div ref={log} className="chat-log" role="log" aria-label="Conversation" aria-live="polite">
        {messages.map((message, index) => (
          <p key={message.id ?? `new-${index}`} className={message.role === 'user' ? 'user' : 'bot'}>
            <strong>{message.role === 'user' ? 'You' : 'DocChat'}:</strong> {message.text}
          </p>
        ))}
      </div>
      {loading && <p role="status">Studying your material...</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={send}>
        <label htmlFor="chat-question">Your question</label>
        <div className="question-row">
          <input id="chat-question" value={input} onChange={(event) => setInput(event.target.value)}
            placeholder="Ask about this document..." maxLength={4000} disabled={!documentId || loading || historyLoading || Boolean(historyError)} />
          <button type="submit" disabled={!documentId || loading || historyLoading || Boolean(historyError) || !input.trim()}>
            {loading ? 'Thinking...' : 'Ask'}
          </button>
        </div>
      </form>
      <p className="disclaimer">
        Answers are AI-generated and may be inaccurate; always check the original material.
        Your document text, question and recent conversation are sent to Google’s Gemini API when you ask.
        Do not upload sensitive material or copyrighted material you do not have the right to use.
        This is a student course project. Conversations are saved privately to your account
        for each document and restored when you return. Logging out hides them from this browser.
      </p>
    </section>
  );
}

export default Chat;
