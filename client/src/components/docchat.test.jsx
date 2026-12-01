import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Uploader from './Uploader';
import Chat from './Chat';
import App from '../App';
import DocumentWorkspace from './DocumentWorkspace';
import RegisterForm from './RegisterForm';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const notes = () => new File(['Plants use sunlight.'], 'notes.txt', { type: 'text/plain' });

test('uploader sends multipart with cookies and displays title and character count', async () => {
  const fetch = vi.fn().mockResolvedValue(response({ id: 7, title: 'notes.txt', chars: 20 }));
  vi.stubGlobal('fetch', fetch);
  const uploaded = vi.fn();
  render(<Uploader onUploaded={uploaded} />);
  await userEvent.upload(screen.getByLabelText('Choose a document'), notes());
  await screen.findByText('Loaded "notes.txt" (20 characters).');
  expect(uploaded).toHaveBeenCalledWith(7, 'notes.txt', 20);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('/api/upload');
  expect(options.credentials).toBe('include');
  expect(options.body.get('file').name).toBe('notes.txt');
  expect(options.headers).toBeUndefined();
});

test('uploader rejects oversized, empty and unsupported files before network access', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<Uploader onUploaded={vi.fn()} />);
  for (const file of [new File(['a'], 'bad.exe'), new File([], 'empty.txt'), new File(['x'.repeat(5 * 1024 * 1024 + 1)], 'huge.txt')]) {
    fireEvent.change(screen.getByLabelText('Choose a document'), { target: { files: [file] } });
    expect(screen.getByRole('alert').textContent).toBeTruthy();
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('uploader shows loading, handles failure and allows retrying the same file', async () => {
  let finish;
  vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValue(response({ id: 1, title: 'notes.txt', chars: 20 })));
  render(<Uploader onUploaded={vi.fn()} />);
  const input = screen.getByLabelText('Choose a document');
  const file = notes();
  await userEvent.upload(input, file);
  expect(input.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('Reading your file...');
  finish(response({ error: 'Please log in.' }, 401));
  expect((await screen.findByRole('alert')).textContent).toBe('Please log in.');
  expect(input.disabled).toBe(false);
  await userEvent.upload(input, file);
  await screen.findByText('Loaded "notes.txt" (20 characters).');
});

test('upload network errors are visible and unmount aborts pending work', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetch);
  const { unmount } = render(<Uploader onUploaded={vi.fn()} />);
  await userEvent.upload(screen.getByLabelText('Choose a document'), notes());
  expect((await screen.findByRole('alert')).textContent).toMatch(/Network problem/);
  await userEvent.upload(screen.getByLabelText('Choose a document'), notes());
  const signal = fetch.mock.calls[1][1].signal;
  unmount();
  expect(signal.aborted).toBe(true);
});

test('chat requires an upload and displays the privacy disclaimer', () => {
  render(<Chat documentId={null} />);
  expect(screen.getByLabelText('Your question').disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Ask' }).disabled).toBe(true);
  expect(screen.getByText(/Google’s Gemini API/).textContent).toMatch(/may be inaccurate/);
});

// Route restoration separately so these assertions describe only POST /api/chat.
const withHistory = (post, history = []) => (url, options) => url.startsWith('/api/history')
  ? Promise.resolve(response({ history })) : post(url, options);
const readyChat = () => waitFor(() => expect(screen.getByLabelText('Your question').disabled).toBe(false));

test('chat sends active ID and question with cookies and renders replies as escaped text', async () => {
  const fetch = vi.fn().mockResolvedValue(response({ reply: '<img src=x onerror=alert(1)> Plants use sunlight.' }));
  vi.stubGlobal('fetch', withHistory(fetch));
  const { container } = render(<Chat documentId={9} />);
  await readyChat();
  await userEvent.type(screen.getByLabelText('Your question'), ' What do plants use? ');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  await screen.findByText(/Plants use sunlight/);
  expect(container.querySelector('img')).toBeNull();
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('/api/chat');
  expect(options.credentials).toBe('include');
  expect(JSON.parse(options.body)).toEqual({ documentId: 9, message: 'What do plants use?' });
  expect(screen.getByLabelText('Your question').value).toBe('');
});

test('pending questions disable duplicate requests, preserve failed input and can retry', async () => {
  let finish;
  const fetch = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValue(response({ reply: 'That isn\'t covered in this document.' }));
  vi.stubGlobal('fetch', withHistory(fetch));
  render(<Chat documentId={1} />);
  await readyChat();
  await userEvent.type(screen.getByLabelText('Your question'), 'Who won?');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(screen.getByRole('button', { name: 'Thinking...' }).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toMatch(/Studying/);
  finish(response({ error: 'Gemini is busy.' }, 503));
  await screen.findByText('Gemini is busy.');
  expect(screen.getByLabelText('Your question').value).toBe('Who won?');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  await screen.findByText(/That isn't covered/);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('chat handles non-JSON and empty responses without fabricating an answer', async () => {
  vi.stubGlobal('fetch', withHistory(vi.fn().mockResolvedValueOnce({ ok: false, json: async () => { throw new SyntaxError('HTML'); } })
    .mockResolvedValueOnce(response({ reply: '' }))));
  render(<Chat documentId={1} />);
  await readyChat();
  await userEvent.type(screen.getByLabelText('Your question'), 'Question?');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Network problem/);
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/No answer/);
  expect(screen.getByRole('log').textContent).toBe('');
});

test('chat unmount aborts an in-flight answer', async () => {
  const fetch = vi.fn().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', withHistory(fetch));
  const { unmount } = render(<Chat documentId={1} />);
  await readyChat();
  await userEvent.type(screen.getByLabelText('Your question'), 'Question?');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  const signal = fetch.mock.calls[0][1].signal;
  unmount();
  expect(signal.aborted).toBe(true);
});

test('App preserves portfolio and theme, resets conversation on upload, hides study tools on logout', async () => {
  let documentId = 0;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/me') return response({ user: { id: 1, name: 'Ada' }, registrationOpen: true });
    if (url === '/api/documents') return response({ documents: [] });
    if (url.startsWith('/api/history')) return response({ history: [] });
    if (url === '/api/health') return response({ message: 'Server is alive' });
    if (url === '/api/upload') return response({ id: ++documentId, title: 'notes.txt', chars: 20 });
    if (url === '/api/chat') return response({ reply: 'Plants use sunlight.' });
    if (url === '/api/logout') return response({ success: true });
    throw new Error(`Unexpected endpoint ${url}`);
  }));
  const { container } = render(<App />);
  await screen.findByText('Welcome, Ada!');
  expect(screen.getByText('My Portfolio')).toBeTruthy();
  expect(screen.getByText('Team Project')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Toggle theme' }));
  expect(container.querySelector('main').className).toBe('dark');
  await userEvent.upload(await screen.findByLabelText('Choose a document'), notes());
  await screen.findByText('Loaded "notes.txt" (20 characters).');
  await readyChat();
  await userEvent.type(screen.getByLabelText('Your question'), 'Question?');
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
  await screen.findByText(/Plants use sunlight/);
  await userEvent.upload(screen.getByLabelText('Choose a document'), notes());
  await waitFor(() => expect(screen.getByRole('log').textContent).toBe(''));
  await userEvent.click(screen.getByRole('button', { name: 'Logout' }));
  await waitFor(() => expect(screen.queryByLabelText('Choose a document')).toBeNull());
  expect(screen.getByText('My Portfolio')).toBeTruthy();
});

test('anonymous App retains login/register forms and never shows upload/chat controls', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => response(url === '/api/me' ? { user: null } : { message: 'Server is alive' })));
  render(<App />);
  await waitFor(() => expect(screen.queryByText(/Checking your session/)).toBeNull());
  expect(screen.queryByLabelText('Choose a document')).toBeNull();
  expect(screen.getByRole('button', { name: /Register/i })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Login' })).toBeTruthy();
});

test('refresh and login restore the latest document and its saved conversation', async () => {
  const fetch = vi.fn(async url => {
    if (url === '/api/me' || url === '/api/login') return response({ user: { id: 1, name: 'Ada' }, registrationOpen: true });
    if (url === '/api/health') return response({ message: 'Server is alive' });
    if (url === '/api/documents') return response({ documents: [{ id: 7, title: 'notes.txt' }] });
    if (url === '/api/history?documentId=7') return response({ history: [{ id: 1, role: 'user', text: 'Mascot?' }, { id: 2, role: 'bot', text: 'Cedar.' }] });
    if (url === '/api/logout') return response({ success: true });
    throw new Error(`Unexpected endpoint ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  const first = render(<App />);
  await screen.findByText(/Cedar/);
  expect(screen.getByLabelText('Your saved documents').value).toBe('7');
  first.unmount();
  render(<App />);
  await screen.findByText(/Cedar/);
  await readyChat();
  await userEvent.click(screen.getByRole('button', { name: 'Logout' }));
  await screen.findByRole('button', { name: 'Login' });
  expect(screen.queryByText(/Cedar/)).toBeNull();
  fireEvent.change(document.getElementById('login-email'), { target: { value: 'ada@example.com' } });
  fireEvent.change(document.getElementById('login-password'), { target: { value: 'test-password' } });
  await userEvent.click(screen.getByRole('button', { name: 'Login' }));
  await screen.findByText(/Cedar/);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/documents')).toHaveLength(3);
});

test('switching saved documents restores the selected conversation and aborts stale history', async () => {
  let late, staleSignal;
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url === '/api/documents') return response({ documents: [{ id: 2, title: 'new.txt' }, { id: 1, title: 'old.txt' }] });
    if (url === '/api/history?documentId=2') {
      staleSignal = options.signal;
      return new Promise(resolve => { late = resolve; });
    }
    return response({ history: [{ id: 1, role: 'bot', text: 'Older document answer.' }] });
  }));
  render(<DocumentWorkspace />);
  await screen.findByText('Loading saved conversation...');
  expect(screen.getByLabelText('Your question').disabled).toBe(true);
  await userEvent.selectOptions(screen.getByLabelText('Your saved documents'), '1');
  await screen.findByText(/Older document answer/);
  expect(staleSignal.aborted).toBe(true);
  late(response({ history: [{ id: 2, role: 'bot', text: 'Stale private answer.' }] }));
  await readyChat();
  expect(screen.queryByText(/Stale private answer/)).toBeNull();
});

test('failed history blocks sending and offers a successful retry', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ error: 'Please log in.' }, 401))
    .mockResolvedValueOnce(response({ history: [{ id: 1, role: 'bot', text: 'Restored answer.' }] })));
  render(<Chat documentId={1} />);
  await screen.findByText('Please log in.');
  expect(screen.getByLabelText('Your question').disabled).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Retry history' }));
  await screen.findByText(/Restored answer/);
  await readyChat();
});

test('failed document restoration offers retry without pretending the account is empty', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('Connection unavailable.'))
    .mockResolvedValueOnce(response({ documents: [] })));
  render(<DocumentWorkspace />);
  await screen.findByText('Connection unavailable.');
  expect(screen.queryByLabelText('Choose a document')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Retry documents' }));
  await screen.findByLabelText('Choose a document');
  expect(screen.getByLabelText('Your question').disabled).toBe(true);
});

test('production registration flag disables the form and forged submit events', async () => {
  const fetch = vi.fn(async url => response(url === '/api/me' ? { user: null, registrationOpen: false } : { message: 'Server is alive' }));
  vi.stubGlobal('fetch', fetch);
  render(<App />);
  await screen.findByText(/Sign-up is disabled/);
  const form = screen.getByRole('form', { name: 'Create an account' });
  expect(form.querySelector('fieldset').disabled).toBe(true);
  fireEvent.submit(form);
  expect(fetch.mock.calls.some(([url]) => url === '/api/register')).toBe(false);
});

test('development registration remains enabled and keeps the eight-character policy', () => {
  render(<RegisterForm disabled={false} onLoggedIn={vi.fn()} />);
  expect(document.getElementById('register-password').minLength).toBe(8);
  expect(screen.getByRole('form', { name: 'Create an account' }).querySelector('fieldset').disabled).toBe(false);
});
