// Checks model availability without sending a document or generating paid output.
import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY?.trim();
const model = process.env.GEMINI_MODEL?.trim();
if (!apiKey || !model) {
  console.error('Set GEMINI_API_KEY and GEMINI_MODEL in server/.env first.');
  process.exitCode = 1;
} else {
  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 20000, retryOptions: { attempts: 1 } } });
    const info = await ai.models.get({ model });
    if (!info.supportedActions?.includes('generateContent')) {
      throw new Error('The configured model does not advertise generateContent.');
    }
    console.log(`PASS: ${model} is available to this key and supports generateContent.`);
    console.log('No document was sent. Test an actual answer in the browser next.');
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 'unknown';
    console.error(`FAIL: Gemini model verification (status: ${status}). Check the key, model, permissions and network. Details suppressed to protect credentials.`);
    process.exitCode = 1;
  }
}
