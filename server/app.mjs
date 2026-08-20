import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.join(__dirname, '..', 'web');
const indexHtmlPath = path.join(webRoot, 'index.html');

const app = express();

async function invoke(req, capability, input) {
  const token = req.headers['x-knowi-capability-token'];
  const res = await fetch(`${process.env.KNOWI_GATEWAY_URL}/v1/capabilities`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Knowi-Capability-Token': token,
    },
    body: JSON.stringify({ capability, input }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data && data.error ? data.error : `Capability ${capability} failed (${res.status})`;
    throw new Error(message);
  }
  return data;
}

app.use(express.json({ limit: '256kb' }));

app.get('/api/transactions', async (req, res) => {
  try {
    const result = await invoke(req, 'data.query', {
      binding: 'pos-transactions',
      limit: 5000,
      fields: ['datetime', 'item_name', 'line_total', 'location_id', 'location_name', 'modifier', 'quantity', 'sales_category', 'transaction_id'],
      sort: [{ field: 'datetime', direction: 'desc' }],
    });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Could not load transactions.' });
  }
});

app.get('/api/dashboard-embed', async (req, res) => {
  try {
    const result = await invoke(req, 'dashboard.embed', {
      binding: 'product-mix',
    });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Could not load the dashboard.' });
  }
});

app.use(express.static(webRoot));

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(indexHtmlPath);
});

const port = Number(process.env.PORT);
app.listen(port, '0.0.0.0', () => {
  console.log(`Countertop server listening on port ${port}`);
});
