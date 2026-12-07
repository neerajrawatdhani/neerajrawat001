const crypto = require('crypto');
const { getRazorpayCredentials } = require('./_razorpay');
const { loadProducts } = require('./_products');
const { addLead } = require('./_leads');
const { getSettings } = require('./_settings');
const { loadMailer } = require('./_mailer');

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  },
  body: JSON.stringify(body),
});

function escHtml(v) {
  return String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function resolvePurchasedItems(rawItems) {
  const catalog = loadProducts();
  const list = Array.isArray(rawItems) ? rawItems : [];
  return list.map(entry => {
    const id = typeof entry === 'string' ? entry : (entry && entry.id);
    const matched = id ? catalog.find(p => String(p.id) === String(id)) : null;
    if (matched) {
      return {
        id: matched.id,
        title: matched.title || matched.name || 'Digital File',
        priceNum: Number(matched.priceNum) || 0,
        category: matched.category || 'Digital Product',
        fileFormat: matched.fileFormat || 'DIGITAL',
        downloadUrl: matched.downloadUrl || matched.fileUrl || ''
      };
    }
    if (entry && typeof entry === 'object') {
      return {
        id: entry.id || '',
        title: String(entry.title || entry.name || 'Digital Product').trim(),
        priceNum: Number(entry.priceNum ?? entry.price) || 0,
        category: String(entry.category || 'Digital Product'),
        fileFormat: String(entry.fileFormat || 'DIGITAL'),
        downloadUrl: String(entry.downloadUrl || entry.fileUrl || '')
      };
    }
    return null;
  }).filter(Boolean);
}

async function runPostPurchaseAutomation({ orderId, paymentId, buyer, items, totalAmount }) {
  const name = String((buyer && buyer.name) || '').trim();
  const email = String((buyer && buyer.email) || '').trim();
  const phone = String((buyer && buyer.phone) || '').trim();
  const itemNames = items.map(x => x.title).join(', ') || 'Digital Product';
  const amountVal = Number(totalAmount) || items.reduce((s, x) => s + (Number(x.priceNum) || 0), 0);
  const amountLabel = amountVal > 0 ? `₹${amountVal.toLocaleString('en-IN')}` : 'Paid';

  let crmLogged = false;
  if (name || email || phone) {
    try {
      addLead({
        id: 'ord_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        timestamp: new Date().toISOString(),
        channel: 'Razorpay Verified Store',
        name: name || email || 'Store Customer',
        company: '',
        country: 'India (+91)',
        countryCode: 'IN',
        mobile: phone || 'N/A',
        email: email || 'N/A',
        service: `Store Purchase: ${itemNames}`,
        timeline: 'Instant Automated Delivery',
        budget: `${amountLabel} (Payment ID: ${paymentId})`,
        message: `[VERIFIED RAZORPAY ORDER]\nItems: ${itemNames}\nOrder ID: ${orderId}\nPayment ID: ${paymentId}\nAmount: ${amountLabel}`,
        status: 'Won',
        followUpDate: '',
        notes: `Razorpay signature verified automatically (${paymentId}). Digital delivery unlocked.`,
        consent: true
      });
      crmLogged = true;
    } catch (e) {
      console.error('[Verify Order CRM Log Error]:', e.message);
    }
  }

  let emailSent = false;
  const settings = getSettings();
  const smtpUser = String(settings.smtpUser || '').trim();
  const smtpPass = String(settings.smtpPass || '').trim();
  const nodemailer = (smtpUser && smtpPass) ? loadMailer() : null;

  if (nodemailer && (email || smtpUser)) {
    try {
      const transporter = nodemailer.createTransport({
        host: String(settings.smtpHost || 'smtp.gmail.com').trim(),
        port: parseInt(settings.smtpPort || '465', 10),
        secure: settings.smtpSecure !== false,
        auth: { user: smtpUser, pass: smtpPass }
      });

      const senderEmail = (settings.fromEmail || smtpUser).trim();
      const fromAddress = `"${settings.fromName || 'Neeraj Rawat | Dhani Tech'}" <${senderEmail}>`;
      const adminTarget = (settings.adminEmail || senderEmail).trim();

      const downloadRows = items.map(it => {
        const hasUrl = Boolean(it.downloadUrl && it.downloadUrl.trim());
        return `
          <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0c1b2a;">${escHtml(it.title)}<div style="font-size:11px;font-weight:500;color:#64748b;">${escHtml(it.category)} · ${escHtml(it.fileFormat)}</div></td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">₹${(Number(it.priceNum) || 0).toLocaleString('en-IN')}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;">
              ${hasUrl
                ? `<a href="${escHtml(it.downloadUrl)}" target="_blank" style="display:inline-block;background:#f28c28;color:#111;font-weight:700;font-size:12px;padding:6px 12px;border-radius:6px;text-decoration:none;">Download File</a>`
                : `<a href="https://wa.me/918708167959?text=${encodeURIComponent(`Hi Neeraj, I purchased ${it.title} (Payment ID: ${paymentId}). Please share the download file.`)}" target="_blank" style="display:inline-block;background:#16a34a;color:#fff;font-weight:700;font-size:12px;padding:6px 12px;border-radius:6px;text-decoration:none;">Get on WhatsApp</a>`}
            </td>
          </tr>
        `;
      }).join('');

      if (email && email.includes('@')) {
        await transporter.sendMail({
          from: fromAddress,
          to: email,
          replyTo: adminTarget,
          subject: `Order Confirmed & Instant Download Ready (${paymentId}) — Dhani Tech`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;color:#0c1b2a;">
              <div style="border-bottom:2px solid #0c1b2a;padding-bottom:14px;margin-bottom:18px;">
                <span style="display:inline-block;background:#dcfce7;color:#166534;font-size:11px;font-weight:800;padding:3px 9px;border-radius:99px;">PAYMENT VERIFIED</span>
                <h2 style="margin:8px 0 4px;font-size:21px;">Thank you for your purchase, ${escHtml(name || 'Valued Customer')}!</h2>
                <p style="margin:0;color:#475569;font-size:13px;">Your digital products are unlocked below for instant access.</p>
              </div>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:18px;font-size:12.5px;">
                <strong>Payment ID:</strong> ${escHtml(paymentId)} &nbsp;|&nbsp;
                <strong>Order ID:</strong> ${escHtml(orderId)} &nbsp;|&nbsp;
                <strong>Total Paid:</strong> ${escHtml(amountLabel)}
              </div>
              <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e2e8f0;">
                <thead>
                  <tr style="background:#0c1b2a;color:#fff;text-align:left;">
                    <th style="padding:9px 12px;">Digital Product</th>
                    <th style="padding:9px 12px;text-align:right;">Price</th>
                    <th style="padding:9px 12px;text-align:right;">Access</th>
                  </tr>
                </thead>
                <tbody>${downloadRows}</tbody>
              </table>
              <p style="margin:18px 0 0;font-size:12px;color:#64748b;">Need customization or setup support? Reply to this email or WhatsApp <a href="https://wa.me/918708167959" style="color:#0c1b2a;font-weight:700;">+91 87081 67959</a>.</p>
            </div>
          `
        });
        emailSent = true;
      }

      if (adminTarget) {
        await transporter.sendMail({
          from: fromAddress,
          to: adminTarget,
          replyTo: email || adminTarget,
          subject: `Verified Digital Store Sale: ${amountLabel} — ${itemNames}`,
          html: `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;border:1px solid #cbd5e1;border-radius:10px;">
              <h3 style="margin-top:0;color:#0f7a4a;">New Verified Razorpay Store Sale</h3>
              <p><strong>Product(s):</strong> ${escHtml(itemNames)}</p>
              <p><strong>Amount Paid:</strong> ${escHtml(amountLabel)}</p>
              <p><strong>Buyer:</strong> ${escHtml(name || 'N/A')} (${escHtml(email || 'No email')} · ${escHtml(phone || 'No phone')})</p>
              <p><strong>Order ID:</strong> ${escHtml(orderId)}<br><strong>Payment ID:</strong> ${escHtml(paymentId)}</p>
            </div>
          `
        });
      }
    } catch (mailErr) {
      console.error('[Verify Order Email Error]:', mailErr.message);
    }
  }

  return { crmLogged, emailSent };
}

// Netlify / AWS Lambda Handler
async function lambdaHandler(event) {
  if (!event) event = {};
  const httpMethod = (event.httpMethod || 'POST').toUpperCase();

  if (httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      },
      body: ''
    };
  }

  if (httpMethod !== 'POST') {
    return json(405, { success: false, verified: false, error: 'Method not allowed' });
  }

  const creds = getRazorpayCredentials();
  const keySecret = process.env.RAZORPAY_KEY_SECRET || creds.keySecret;
  if (!keySecret) {
    console.error('RAZORPAY_KEY_SECRET missing in environment');
    return json(500, { success: false, verified: false, error: 'Payment verification is not configured' });
  }

  let body;
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body || '{}') : (event.body || {});
  } catch {
    return json(400, { success: false, verified: false, error: 'Invalid JSON body' });
  }

  const orderId = body.razorpay_order_id || body.order_id || body.orderId;
  const paymentId = body.razorpay_payment_id || body.payment_id || body.paymentId;
  const signature = body.razorpay_signature || body.signature;

  if (!orderId || !paymentId || !signature) {
    return json(400, { success: false, verified: false, error: 'Missing payment fields' });
  }

  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!valid) {
    console.warn('Signature mismatch for order', orderId);
    return json(400, { success: false, verified: false, error: 'Payment signature verification failed' });
  }

  const resolvedItems = resolvePurchasedItems(body.items);
  let automation = { crmLogged: false, emailSent: false };
  if (body.buyer || resolvedItems.length) {
    automation = await runPostPurchaseAutomation({
      orderId,
      paymentId,
      buyer: body.buyer || {},
      items: resolvedItems,
      totalAmount: body.totalAmount
    });
  }

  return json(200, {
    success: true,
    verified: true,
    message: 'Payment verified successfully',
    order_id: orderId,
    payment_id: paymentId,
    crmLogged: automation.crmLogged,
    emailSent: automation.emailSent,
    verifiedDownloads: resolvedItems
  });
}

// Vercel / Express / Node.js HTTP Handler
async function nodeHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    if (res.writeHead) res.writeHead(200);
    else if (res.status) res.status(200);
    return res.end();
  }

  const event = {
    httpMethod: req.method,
    body: req.body,
    headers: req.headers
  };

  const result = await lambdaHandler(event);
  const status = result.statusCode || 200;
  const payload = JSON.parse(result.body);

  if (res.status && res.json) {
    return res.status(status).json(payload);
  }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  return res.end(result.body);
}

module.exports = async function handler(reqOrEvent, resOrContext) {
  if (resOrContext && typeof resOrContext.end === 'function') {
    return nodeHandler(reqOrEvent, resOrContext);
  }
  return lambdaHandler(reqOrEvent);
};

module.exports.handler = lambdaHandler;
exports.handler = lambdaHandler;
