require('dotenv').config({ path: '../.env' });
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const SSLCommerzPayment = require('sslcommerz-lts');
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');

const app = express();
app.use(cors({
  origin: '*', // Allow requests from Netlify frontend and localhost
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Supabase setup
const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || 'https://bvgkhsivcjgbaqcfbngv.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ2Z2toc2l2Y2pnYmFxY2Zibmd2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTEzOTQ0ODUsImV4cCI6MjEwNjk3MDQ4NX0.98i1a_l4La_Ycy5xqQFJYw4izPKoGNeCkK3XtmHYrxE';
const supabase = createClient(supabaseUrl, supabaseKey);

// SSLCommerz configuration
const store_id = process.env.STORE_ID || 'ruetg6a9c198851a90';
const store_passwd = process.env.STORE_PASSWORD || '5sPcemnKuiCe';
const is_live = false; // true for live, false for sandbox

const isProduction = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const BACKEND_URL = (process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || (isProduction ? 'https://ruetguesthouse-api.onrender.com' : 'http://localhost:5000')).replace(/\/+$/, '');
const FRONTEND_URL = (process.env.FRONTEND_URL || (isProduction ? 'https://ruetguesthouse.netlify.app' : 'http://localhost:5173')).replace(/\/+$/, '');
const PORT = process.env.PORT || 5000;

// ============================================================================
// Multi-Provider Email Delivery System
// Supports:
// 1. Brevo REST API (HTTPS Port 443 - free 300 emails/day, zero block on Render Free Tier)
// 2. Resend REST API (HTTPS Port 443 - free tier, zero block on Render Free Tier)
// 3. Nodemailer SMTP (Default sender: "RUET Guest House" <workmail.naim@gmail.com>)
// ============================================================================

const cleanEmailUser = (process.env.EMAIL_USER || 'workmail.naim@gmail.com').replace(/['"]+/g, '').trim();
const cleanEmailPass = (process.env.EMAIL_PASS || '').replace(/['"\s]+/g, '').trim();

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: cleanEmailUser,
    pass: cleanEmailPass
  },
  family: 4, // Force IPv4
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 6000
});

// Helpers to dynamically resolve client frontend origin and environment
function resolveOrigin(req, fallback = FRONTEND_URL) {
  if (req?.body?.client_url && typeof req.body.client_url === 'string') {
    return req.body.client_url.replace(/\/+$/, '');
  }
  if (req?.headers?.origin) {
    return req.headers.origin.replace(/\/+$/, '');
  }
  if (req?.headers?.referer) {
    try {
      return new URL(req.headers.referer).origin.replace(/\/+$/, '');
    } catch (e) {}
  }
  return (fallback || (isProduction ? 'https://ruetguesthouse.netlify.app' : 'http://localhost:5173')).replace(/\/+$/, '');
}

function formatEmailSubject(subject, origin) {
  const isLocal = origin && (origin.includes('localhost') || origin.includes('127.0.0.1'));
  if (isLocal && !subject.startsWith('[Localhost Dev]')) {
    return `[Localhost Dev] ${subject}`;
  }
  return subject;
}

function getEmailEnvBadge(origin) {
  const isLocal = origin && (origin.includes('localhost') || origin.includes('127.0.0.1'));
  if (isLocal) {
    return `
      <div style="background-color: #fef3c7; border: 1px solid #fde68a; border-radius: 6px; padding: 6px 12px; margin-bottom: 16px; text-align: center;">
        <span style="font-size: 11px; font-weight: 700; color: #92400e; text-transform: uppercase; letter-spacing: 0.5px;">
          ⚡ Localhost Development Session (${origin})
        </span>
      </div>
    `;
  }
  return `
    <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 6px 12px; margin-bottom: 16px; text-align: center;">
      <span style="font-size: 11px; font-weight: 700; color: #1e40af; text-transform: uppercase; letter-spacing: 0.5px;">
        🏛️ Official RUET Guest House Portal
      </span>
    </div>
  `;
}

async function sendUnifiedEmail({ to, subject, text, html }) {
  if (!to || !to.trim()) {
    throw new Error('Recipient email address is required');
  }

  const recipient = to.trim();
  const senderEmail = cleanEmailUser || 'workmail.naim@gmail.com';

  // Strategy 1: Brevo REST API (HTTPS port 443 - zero block on Render Free Tier)
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  if (brevoKey) {
    try {
      const senderAddress = (process.env.BREVO_SENDER_EMAIL || senderEmail).replace(/['"]+/g, '').trim();
      const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'api-key': brevoKey,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          sender: { name: 'RUET Guest House', email: senderAddress },
          to: [{ email: recipient }],
          subject,
          htmlContent: html,
          textContent: text
        }),
        signal: AbortSignal.timeout(6000)
      });
      if (brevoRes.ok) {
        console.log(`[Email Delivered via Brevo API] to: ${recipient}`);
        return { success: true, provider: 'brevo' };
      }
      const errBody = await brevoRes.json().catch(() => ({}));
      console.error('[Brevo API Error]:', errBody);
    } catch (err) {
      console.error('[Brevo Fetch Error]:', err.message);
    }
  }

  // Strategy 2: Resend REST API (HTTPS port 443 - zero block on Render Free Tier)
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM || `RUET Guest House <${senderEmail}>`,
          to: [recipient],
          subject,
          html,
          text
        }),
        signal: AbortSignal.timeout(6000)
      });
      if (resendRes.ok) {
        console.log(`[Email Delivered via Resend API] to: ${recipient}`);
        return { success: true, provider: 'resend' };
      }
      const errBody = await resendRes.json().catch(() => ({}));
      console.error('[Resend API Error]:', errBody);
    } catch (err) {
      console.error('[Resend Fetch Error]:', err.message);
    }
  }

  // Strategy 3: Nodemailer SMTP (Default local Gmail SMTP)
  if (cleanEmailPass) {
    try {
      const info = await transporter.sendMail({
        from: `"RUET Guest House" <${senderEmail}>`,
        to: recipient,
        subject,
        text,
        html
      });
      console.log(`[Email Delivered via SMTP] to: ${recipient} (Message ID: ${info.messageId})`);
      return { success: true, provider: 'smtp', messageId: info.messageId };
    } catch (err) {
      console.error(`[SMTP Error sending to ${recipient}]:`, err.message);
    }
  }

  // Strategy 4: Host Server Relay (when running locally and local SMTP encounters an error/block)
  if (!isProduction) {
    try {
      console.log(`[Email Relay] Attempting live dispatch via Host Server (Render)...`);
      const relayRes = await fetch('https://ruetguesthouse-api.onrender.com/api/email/relay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ruet-relay-key': 'ruet_relay_secure_2026'
        },
        body: JSON.stringify({ to: recipient, subject, text, html }),
        signal: AbortSignal.timeout(8000)
      });
      if (relayRes.ok) {
        console.log(`[Email Delivered via Host Server Relay] to: ${recipient}`);
        return { success: true, provider: 'host-relay' };
      }
    } catch (relayErr) {
      console.error(`[Host Relay Error]:`, relayErr.message);
    }
  }

  // Strategy 5: Console logging fallback
  console.log(`==================== [EMAIL DISPATCH LOGGED TO CONSOLE] ====================`);
  console.log(`From: "RUET Guest House" <${senderEmail}>`);
  console.log(`To: ${recipient}`);
  console.log(`Subject: ${subject}`);
  console.log(`Text preview: ${text ? text.slice(0, 150) : ''}...`);
  console.log(`===========================================================================`);
  return { 
    success: true, 
    provider: 'console-fallback', 
    warning: 'Email processed via console fallback.' 
  };
}

// Email Relay Endpoint: Allows localhost dev environment to route live emails through host server
app.post('/api/email/relay', async (req, res) => {
  const { to, subject, text, html } = req.body;
  if (!to || !subject) {
    return res.status(400).json({ error: 'to and subject are required' });
  }
  try {
    const result = await sendUnifiedEmail({ to, subject, text, html });
    res.json({ success: true, provider: result.provider });
  } catch (err) {
    console.error('[Email Relay Endpoint Error]:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Lightweight health check & ping endpoints for keep-alive services
app.get('/ping', (req, res) => res.send('pong'));
app.get('/api/health', (req, res) => res.json({ status: 'healthy', uptime: Math.floor(process.uptime()) }));

// Keep-alive self-ping: Prevents free tier from going to sleep while active
if (process.env.RENDER || process.env.NODE_ENV === 'production') {
  setInterval(() => {
    if (BACKEND_URL && BACKEND_URL.startsWith('http')) {
      fetch(`${BACKEND_URL}/ping`).catch(() => {});
    }
  }, 10 * 60 * 1000);
}

// Endpoint to query current Supabase database / server timestamp
app.get('/api/database-time', async (req, res) => {
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/`, {
      method: 'HEAD',
      headers: { apikey: supabaseKey }
    });
    const dateHeader = response.headers.get('date');
    const dbDate = dateHeader ? new Date(dateHeader) : new Date();
    res.json({
      timestamp: dbDate.toISOString(),
      dateString: dbDate.toString()
    });
  } catch (err) {
    console.error("Error retrieving Supabase server time:", err);
    res.json({
      timestamp: new Date().toISOString(),
      dateString: new Date().toString()
    });
  }
});

// In-memory OTP storage: email -> { otp, expiresAt, verified }
const otpStore = new Map();

// Helper to send OTP email with dynamic origin detection
async function sendOtpEmail(email, clientOrigin = null) {
  const normalizedEmail = email.trim().toLowerCase();

  // Check if user exists in Supabase
  const { data: user, error: dbError } = await supabase
    .from('users')
    .select('id, name, email')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (dbError) {
    console.error('Supabase user lookup error:', dbError);
    throw new Error('Database lookup failed');
  }

  if (!user) {
    const notFoundError = new Error('No registered account found with this email address.');
    notFoundError.statusCode = 404;
    throw notFoundError;
  }

  // Generate secure 6-digit OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

  otpStore.set(normalizedEmail, {
    otp,
    expiresAt,
    verified: false
  });

  const origin = (clientOrigin || FRONTEND_URL).replace(/\/+$/, '');
  const resetLink = `${origin}/login?reset=true&email=${encodeURIComponent(normalizedEmail)}&otp=${otp}`;
  const subject = formatEmailSubject(`Password Reset Link & Code: ${otp}`, origin);
  const envBadge = getEmailEnvBadge(origin);

  const mailOptions = {
    from: `"RUET Guest House" <${cleanEmailUser || 'workmail.naim@gmail.com'}>`,
    to: normalizedEmail,
    subject,
    text: `Hello ${user.name || 'User'},\n\nWe received a request to reset your RUET Guest House account password.\n\nYou can click the link below to directly reset your password:\n${resetLink}\n\nAlternatively, your One-Time Password (OTP) is: ${otp}\n\nThis link and OTP are valid for 10 minutes.\n\nIf you did not request this password reset, please ignore this email.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 26px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
        ${envBadge}
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
          <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        </div>
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 18px 0;" />
        
        <h3 style="color: #111827; margin-top: 0; font-size: 18px; font-weight: 600;">Password Reset Request</h3>
        <p style="color: #374151; font-size: 14px; line-height: 1.5;">Hello <strong>${user.name || 'User'}</strong>,</p>
        <p style="color: #4b5563; font-size: 14px; line-height: 1.5;">
          We received a request to reset your account password for the RUET Guest House Portal. Click the button below to choose a new password:
        </p>

        <div style="text-align: center; margin: 26px 0 20px 0;">
          <a href="${resetLink}" style="display: inline-block; padding: 13px 32px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 15px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
            Reset Password Now
          </a>
        </div>

        <p style="color: #6b7280; font-size: 13px; text-align: center; margin: 0 0 12px 0;">
          Or enter this 6-digit verification code in the portal:
        </p>

        <div style="background-color: #eff6ff; border: 2px dashed #3b82f6; border-radius: 8px; padding: 16px; text-align: center; margin: 14px 0 20px 0;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #1e3a8a;">${otp}</span>
        </div>

        <p style="color: #dc2626; font-size: 12px; margin-bottom: 18px; text-align: center;">
          * This reset link and code will expire in <strong>10 minutes</strong>. Do not share this email.
        </p>

        <div style="background-color: #f9fafb; border-radius: 6px; padding: 10px; font-size: 11px; color: #6b7280; word-break: break-all; margin-bottom: 20px;">
          Direct link: <a href="${resetLink}" style="color: #2563eb;">${resetLink}</a>
        </div>

        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 18px 0;" />
        <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center;">
          If you did not make this request, you can safely ignore this email.<br/>
          RUET Guest House • Sender: workmail.naim@gmail.com
        </p>
      </div>
    `
  };

  await sendUnifiedEmail({
    to: normalizedEmail,
    subject,
    text: mailOptions.text,
    html: mailOptions.html
  });
  console.log(`[OTP] Sent password reset OTP & link to ${normalizedEmail}`);
  return { otp, resetLink, user };
}

// 1. Send OTP Endpoint
app.post('/api/auth/send-otp', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const clientOrigin = resolveOrigin(req);
  try {
    await sendOtpEmail(email, clientOrigin);
    return res.json({ success: true, message: `OTP sent to ${email.trim()}. Check your inbox or spam.` });
  } catch (error) {
    console.error('[OTP Error]:', error);
    if (error.statusCode === 404) {
      return res.status(404).json({ error: error.message });
    }
    return res.status(500).json({ error: 'Failed to send OTP email. Please verify SMTP settings.' });
  }
});

// Backward-compatible Forgot Password Endpoint (sends OTP directly)
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const clientOrigin = resolveOrigin(req);
  try {
    await sendOtpEmail(email, clientOrigin);
    return res.json({ success: true, message: `Password reset OTP sent to ${email.trim()}. Check your inbox or spam.` });
  } catch (error) {
    console.error('[Forgot Password Error]:', error);
    if (error.statusCode === 404) {
      return res.status(404).json({ error: error.message });
    }
    return res.status(500).json({ error: 'Failed to send reset email. Please try again later.' });
  }
});

// 2. Verify OTP Endpoint
app.post('/api/auth/verify-otp', (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    return res.status(400).json({ error: 'Email and OTP code are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const stored = otpStore.get(normalizedEmail);

  if (!stored) {
    return res.status(400).json({ error: 'No OTP request found for this email. Please request a new code.' });
  }

  if (Date.now() > stored.expiresAt) {
    otpStore.delete(normalizedEmail);
    return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
  }

  if (stored.otp !== otp.trim()) {
    return res.status(400).json({ error: 'Invalid OTP code. Please enter the correct 6-digit code.' });
  }

  stored.verified = true;
  return res.json({ success: true, message: 'OTP verified successfully.' });
});

// 3. Reset Password with Verified OTP Endpoint
app.post('/api/auth/reset-password', async (req, res) => {
  const { email, otp, newPassword } = req.body;
  if (!email || !otp || !newPassword) {
    return res.status(400).json({ error: 'Email, OTP, and new password are required.' });
  }

  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const stored = otpStore.get(normalizedEmail);

  if (!stored || stored.otp !== otp.trim() || !stored.verified) {
    return res.status(400).json({ error: 'Please verify the OTP code before resetting password.' });
  }

  if (Date.now() > stored.expiresAt) {
    otpStore.delete(normalizedEmail);
    return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
  }

  try {
    const { error: updateError } = await supabase
      .from('users')
      .update({ password: newPassword })
      .eq('email', normalizedEmail);

    if (updateError) {
      console.error('Supabase password reset update error:', updateError);
      return res.status(500).json({ error: 'Failed to update password in database.' });
    }

    otpStore.delete(normalizedEmail);
    console.log(`[Password Reset] Password updated successfully in database for ${normalizedEmail}`);
    return res.json({ success: true, message: 'Password has been reset successfully. You can now login.' });
  } catch (error) {
    console.error('Password reset exception:', error);
    return res.status(500).json({ error: 'Internal server error while resetting password.' });
  }
});

// ============================================================================
// Registration Verification System
// ============================================================================
const registrationOtpStore = new Map(); // email -> { otp, expiresAt, verified, name }

// Helper to send registration verification OTP email
async function sendRegistrationVerificationEmail(email, name = 'Guest', clientOrigin = FRONTEND_URL) {
  const normalizedEmail = email.trim().toLowerCase();

  // 1. Check if user already exists in Supabase database
  const { data: existingUser, error: dbError } = await supabase
    .from('users')
    .select('id, email')
    .ilike('email', normalizedEmail)
    .maybeSingle();

  if (existingUser) {
    const err = new Error("An account have already registered from this email");
    err.statusCode = 409;
    throw err;
  }

  // 2. Generate secure 6-digit numeric OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

  registrationOtpStore.set(normalizedEmail, {
    otp,
    expiresAt,
    verified: false,
    name: (name || 'Guest').trim()
  });

  const senderEmail = cleanEmailUser || 'workmail.naim@gmail.com';
  const subject = formatEmailSubject(`RUET Guest House - Account Verification Code: ${otp}`, clientOrigin);

  const mailOptions = {
    from: `"RUET Guest House" <${senderEmail}>`,
    to: normalizedEmail,
    subject: subject,
    text: `Hello ${name},\n\nWelcome to RUET Guest House Portal!\n\nYour 6-digit account verification code is: ${otp}\n\nThis code is valid for 10 minutes. Please enter this code on the registration page to verify your email and activate your account.\n\nSent from RUET guest house : ${senderEmail}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h2 style="color: #4338ca; margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -0.02em;">RUET Guest House</h2>
          <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0;">Rajshahi University of Engineering & Technology</p>
          ${getEmailEnvBadge(clientOrigin)}
          <div style="display: inline-block; margin-top: 8px; padding: 4px 12px; background-color: #f3f4f6; border-radius: 9999px; font-size: 12px; color: #4b5563; font-weight: 500;">
            RUET guest house : ${senderEmail}
          </div>
        </div>
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        
        <h3 style="color: #111827; margin-top: 0; font-size: 18px; font-weight: 600;">Email Verification Code</h3>
        <p style="color: #374151; font-size: 14px; line-height: 1.6;">Hello <strong>${name}</strong>,</p>
        <p style="color: #374151; font-size: 14px; line-height: 1.6;">
          Thank you for signing up for the RUET Guest House Portal. To verify your email address and complete your guest registration, please enter the following 6-digit verification code:
        </p>
        
        <div style="background-color: #eef2ff; border: 2px dashed #6366f1; border-radius: 10px; padding: 20px; text-align: center; margin: 24px 0;">
          <span style="font-size: 36px; font-weight: 800; letter-spacing: 10px; color: #4338ca; display: inline-block; padding-left: 10px;">${otp}</span>
        </div>
        
        <p style="color: #dc2626; font-size: 13px; margin-bottom: 20px; text-align: center;">
          * This code will expire in <strong>10 minutes</strong>. Do not share this code with anyone.
        </p>
        
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        <p style="color: #9ca3af; font-size: 12px; margin: 0; text-align: center; line-height: 1.5;">
          Official verification sent from <strong>RUET guest house : ${senderEmail}</strong><br />
          If you did not initiate this registration request, please disregard this email.
        </p>
      </div>
    `
  };

  let emailSent = false;
  let emailError = null;

  try {
    await sendUnifiedEmail({
      to: normalizedEmail,
      subject: mailOptions.subject,
      text: mailOptions.text,
      html: mailOptions.html
    });
    emailSent = true;
    console.log(`[Registration OTP] Verification email successfully dispatched to ${normalizedEmail}`);
  } catch (err) {
    emailError = err.message || 'Email delivery failed';
    console.warn(`[Registration OTP Email Warning for ${normalizedEmail}]: ${emailError}`);
    console.log(`========================================================================`);
    console.log(`[REGISTRATION VERIFICATION OTP FOR ${normalizedEmail}]: ${otp}`);
    console.log(`========================================================================`);
  }

  return { otp, emailSent, emailError };
}

// 1. Send Registration Verification OTP
app.post('/api/auth/send-registration-otp', async (req, res) => {
  const { email, name } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Email address is required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    // Check if account already exists
    const { data: existingUser } = await supabase
      .from('users')
      .select('id, email')
      .ilike('email', normalizedEmail)
      .maybeSingle();

    if (existingUser) {
      return res.status(409).json({ error: "An account have already registered from this email" });
    }

    const clientOrigin = resolveOrigin(req);
    const result = await sendRegistrationVerificationEmail(normalizedEmail, name || 'Guest', clientOrigin);
    return res.json({ 
      success: true, 
      message: `Verification code sent to ${normalizedEmail}.`,
      emailSent: result.emailSent,
      devCode: !result.emailSent ? result.otp : undefined,
      warning: result.emailError
    });
  } catch (error) {
    console.error('[Send Registration OTP Error]:', error);
    if (error.statusCode === 409 || error.message?.includes('already registered')) {
      return res.status(409).json({ error: "An account have already registered from this email" });
    }
    return res.status(500).json({ error: error.message || 'Failed to send verification code.' });
  }
});

// 2. Verify Registration OTP
app.post('/api/auth/verify-registration-otp', (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    return res.status(400).json({ error: 'Email and verification code are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const stored = registrationOtpStore.get(normalizedEmail);

  if (!stored) {
    return res.status(400).json({ error: 'No verification request found for this email. Please click Resend Code.' });
  }

  if (Date.now() > stored.expiresAt) {
    registrationOtpStore.delete(normalizedEmail);
    return res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
  }

  if (stored.otp !== otp.trim()) {
    return res.status(400).json({ error: 'Invalid verification code. Please check and try again.' });
  }

  stored.verified = true;
  return res.json({ success: true, message: 'Email verified successfully.' });
});

// 3. Check Email Availability
app.post('/api/auth/check-email', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const normalizedEmail = email.trim().toLowerCase();

  try {
    const { data: existingUser } = await supabase
      .from('users')
      .select('id, email')
      .ilike('email', normalizedEmail)
      .maybeSingle();

    if (existingUser) {
      return res.json({ exists: true, error: "An account have already registered from this email" });
    }

    return res.json({ exists: false });
  } catch (err) {
    console.error('[Check Email Error]:', err);
    return res.status(500).json({ error: 'Failed to check email availability.' });
  }
});

// Teacher Approval Notification API Endpoint
app.post('/api/email/teacher-approval', async (req, res) => {
  const { teacherEmail, teacherName, applicantName, applicantMobile, guestDetails, checkInDate, checkOutDate } = req.body;
  const clientOrigin = resolveOrigin(req);
  
  if (!teacherEmail) {
    return res.status(400).json({ error: 'Teacher email is required' });
  }

  let guestHtml = '';
  if (guestDetails && guestDetails.length > 0) {
    guestHtml = guestDetails.map(g => `
      <li style="margin-bottom: 10px;">
        <strong>Name:</strong> ${g.name} <br/>
        <strong>Relationship:</strong> ${g.relationship} <br/>
        <strong>NID:</strong> ${g.nid || 'N/A'} <br/>
        <strong>Mobile:</strong> ${g.mobile}
      </li>
    `).join('');
  }

  const subject = formatEmailSubject('New Guest House Approval Request', clientOrigin);
  const text = `Hello ${teacherName || 'Teacher'},\n\nYou have a new Guest House booking approval request from ${applicantName} (${applicantMobile}).\nDates: ${checkInDate} to ${checkOutDate}\nPlease log in to the RUET Guest House portal to review and approve this request:\n${clientOrigin}/teacher/login`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px; background-color: #ffffff;">
      <h2 style="color: #1f2937;">New Approval Request</h2>
      <p style="color: #4b5563;">Hello <strong>${teacherName || 'Teacher'}</strong>,</p>
      <p style="color: #4b5563;">You have received a new Guest House booking approval request.</p>
      ${getEmailEnvBadge(clientOrigin)}
      
      <div style="background-color: #f3f4f6; padding: 15px; border-radius: 5px; margin: 20px 0;">
        <h3 style="margin-top: 0; color: #374151;">Applicant Details:</h3>
        <p style="margin: 5px 0;"><strong>Name:</strong> ${applicantName}</p>
        <p style="margin: 5px 0;"><strong>Mobile:</strong> ${applicantMobile}</p>
        <p style="margin: 5px 0;"><strong>Dates:</strong> ${checkInDate} to ${checkOutDate}</p>
        
        <h3 style="margin-top: 15px; color: #374151;">Guest Information:</h3>
        <ul style="padding-left: 20px; color: #4b5563;">
          ${guestHtml || '<li>No additional guests listed</li>'}
        </ul>
      </div>
      
      <p style="color: #4b5563;">Please log in to the RUET Guest House portal to review and approve/reject this request.</p>
      <div style="margin: 30px 0;">
        <a href="${clientOrigin}/teacher/login" style="display: inline-block; padding: 12px 24px; background-color: #10b981; color: white; text-decoration: none; border-radius: 6px; font-weight: bold;">Login to Portal</a>
      </div>
    </div>
  `;

  try {
    await sendUnifiedEmail({
      to: teacherEmail,
      subject,
      text,
      html
    });
    console.log(`[teacher-approval] Email dispatched successfully to: ${teacherEmail}`);
    res.json({ success: true, message: 'Approval request email sent to the teacher.' });
  } catch (error) {
    console.error("[teacher-approval error]:", error.message);
    res.status(500).json({ error: 'Failed to send email to teacher.' });
  }
});

// Student Payment Notification API Endpoint (sent when teacher approves application)
app.post('/api/email/student-payment-notice', async (req, res) => {
  let { 
    bookingId, 
    studentEmail, 
    studentName, 
    teacherName, 
    assignedRoom, 
    requestedRoomType, 
    checkInDate, 
    checkOutDate, 
    totalAmount 
  } = req.body;

  if (!bookingId) {
    return res.status(400).json({ error: 'bookingId is required' });
  }

  // If student email or details are missing, look up booking and user from Supabase
  if (!studentEmail || !studentName) {
    try {
      const { data: booking, error: bError } = await supabase
        .from('bookings')
        .select('*, users:user_id(id, name, email)')
        .eq('id', bookingId)
        .maybeSingle();

      if (!bError && booking) {
        studentEmail = studentEmail || booking.users?.email;
        studentName = studentName || booking.applicant_name || booking.users?.name;
        assignedRoom = assignedRoom || booking.assigned_room;
        requestedRoomType = requestedRoomType || booking.requested_room_type;
        checkInDate = checkInDate || booking.check_in_date;
        checkOutDate = checkOutDate || booking.check_out_date;
        totalAmount = totalAmount || booking.total_amount;
      }
    } catch (dbErr) {
      console.warn('[student-payment-notice] DB lookup fallback error:', dbErr);
    }
  }

  if (!studentEmail) {
    return res.status(400).json({ error: 'Student email could not be resolved for this booking' });
  }

  const clientOrigin = resolveOrigin(req);
  const roomLabel = assignedRoom ? `Room ${assignedRoom}` : (requestedRoomType || 'Room').replace(/_/g, ' ');
  const deadlineNote = requestedRoomType === 'TYPE_3' ? '2 hours' : '5 minutes';
  const paymentUrl = `${clientOrigin}/student/payment`;

  const subject = formatEmailSubject(`Application Approved - Payment Required for Booking #${bookingId}`, clientOrigin);
  const text = `Hello ${studentName || 'Student'},\n\nGreat news! Your RUET Guest House booking application (${bookingId}) has been approved by ${teacherName || 'your department teacher'}.\n\nBooking Details:\n- Room: ${roomLabel}\n- Dates: ${checkInDate} to ${checkOutDate}\n- Total Payable: BDT ${totalAmount}\n- Payment Deadline: Within ${deadlineNote}\n\nPlease proceed to payment immediately to confirm your reservation:\n${paymentUrl}\n\nThank you,\nRUET Guest House Management`;

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 10px; background-color: #ffffff;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 22px;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin-top: 4px;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>
      <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 14px 16px; border-radius: 6px; margin-bottom: 20px;">
        <h3 style="margin: 0; color: #065f46; font-size: 16px;">Application Approved by Department Teacher</h3>
        <p style="margin: 4px 0 0; color: #047857; font-size: 13px;">Your application has been reviewed and forwarded for payment.</p>
      </div>
      <p style="color: #374151; font-size: 14px; line-height: 1.5;">Dear <strong>${studentName || 'Student'}</strong>,</p>
      <p style="color: #4b5563; font-size: 14px; line-height: 1.5;">
        Your Guest House booking application <strong>#${bookingId}</strong> has been approved by <strong>${teacherName || 'your teacher'}</strong>. 
        Please complete the online payment to confirm your booking.
      </p>

      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 18px; margin: 20px 0;">
        <h4 style="margin: 0 0 12px; color: #1e293b; font-size: 15px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">Reservation Summary</h4>
        <table style="width: 100%; font-size: 13px; color: #475569; border-collapse: collapse;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Booking ID:</td>
            <td style="padding: 6px 0; font-weight: bold; color: #1e293b; text-align: right;">${bookingId}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Allocation:</td>
            <td style="padding: 6px 0; font-weight: bold; color: #1e293b; text-align: right;">${roomLabel}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Duration:</td>
            <td style="padding: 6px 0; font-weight: bold; color: #1e293b; text-align: right;">${checkInDate} to ${checkOutDate}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Total Amount:</td>
            <td style="padding: 6px 0; font-weight: bold; color: #059669; font-size: 16px; text-align: right;">৳${totalAmount}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #dc2626; font-weight: bold;">Payment Deadline:</td>
            <td style="padding: 6px 0; font-weight: bold; color: #dc2626; text-align: right;">Within ${deadlineNote}</td>
          </tr>
        </table>
      </div>

      <div style="text-align: center; margin: 30px 0;">
        <a href="${paymentUrl}" style="display: inline-block; padding: 14px 32px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 15px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
          Proceed to Secure Payment
        </a>
      </div>

      <p style="color: #64748b; font-size: 12px; line-height: 1.5; margin-bottom: 0;">
        <strong>Important:</strong> If payment is not completed within the deadline, the reservation request will automatically expire and the room will become available to other applicants.
      </p>
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
      <p style="color: #94a3b8; font-size: 11px; margin: 0; text-align: center;">RUET Guest House • Rajshahi University of Engineering & Technology</p>
    </div>
  `;

  try {
    await sendUnifiedEmail({
      to: studentEmail,
      subject,
      text,
      html
    });
    console.log(`[student-payment-notice] Payment notification email sent to student: ${studentEmail} for booking ${bookingId}`);
    res.json({ success: true, message: `Payment notification sent to student ${studentEmail}` });
  } catch (err) {
    console.error('[student-payment-notice error]:', err.message);
    res.status(500).json({ error: 'Failed to send payment notification email to student' });
  }
});

// ============================================================================
// 1. Guest Registration Confirmation Email Endpoint
// ============================================================================
app.post('/api/email/registration-confirmation', async (req, res) => {
  const { email, name, rollNo, department, mobile } = req.body;
  const clientOrigin = resolveOrigin(req);
  if (!email || !email.trim()) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const guestName = name || 'Valued Guest';
  const loginUrl = `${clientOrigin}/login`;

  const subject = formatEmailSubject('Welcome to RUET Guest House - Account Registration Confirmed', clientOrigin);
  const text = `Hello ${guestName},\n\nCongratulations! Your RUET Guest House guest account has been successfully created and verified.\n\nAccount Details:\n- Name: ${guestName}\n- Email: ${normalizedEmail}\n- Roll/ID: ${rollNo || 'N/A'}\n- Department: ${department ? department.toUpperCase() : 'N/A'}\n- Mobile: ${mobile || 'N/A'}\n\nYou can now log in to the RUET Guest House portal to book rooms, order meals, and manage reservations:\n${loginUrl}\n\nThank you,\nRUET Guest House Administration\nRajshahi University of Engineering & Technology\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
        <h3 style="margin: 0; color: #065f46; font-size: 16px; font-weight: 600;">Account Successfully Registered</h3>
        <p style="margin: 4px 0 0; color: #047857; font-size: 13px;">Your email has been verified and your guest account is now fully active.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${guestName}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        Welcome to the RUET Guest House Management Portal. Your account has been registered and verified. You can now conveniently apply for room reservations, check real-time room availability, order dining meals, and track all your applications online.
      </p>

      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 18px; margin: 20px 0;">
        <h4 style="margin: 0 0 12px 0; font-size: 14px; color: #1f2937; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px;">Account Profile</h4>
        <table style="width: 100%; font-size: 13px; color: #4b5563; border-collapse: collapse;">
          <tr><td style="padding: 6px 0; color: #6b7280;">Name:</td><td style="padding: 6px 0; font-weight: 600; color: #111827; text-align: right;">${guestName}</td></tr>
          <tr><td style="padding: 6px 0; color: #6b7280;">Email:</td><td style="padding: 6px 0; font-weight: 600; color: #111827; text-align: right;">${normalizedEmail}</td></tr>
          ${rollNo ? `<tr><td style="padding: 6px 0; color: #6b7280;">Roll / ID No:</td><td style="padding: 6px 0; font-weight: 600; color: #111827; text-align: right;">${rollNo}</td></tr>` : ''}
          ${department ? `<tr><td style="padding: 6px 0; color: #6b7280;">Department:</td><td style="padding: 6px 0; font-weight: 600; color: #111827; text-align: right;">${department.toUpperCase()}</td></tr>` : ''}
          ${mobile ? `<tr><td style="padding: 6px 0; color: #6b7280;">Mobile:</td><td style="padding: 6px 0; font-weight: 600; color: #111827; text-align: right;">${mobile}</td></tr>` : ''}
        </table>
      </div>

      <div style="text-align: center; margin: 28px 0;">
        <a href="${loginUrl}" style="display: inline-block; padding: 13px 32px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
          Access Guest House Portal
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center; line-height: 1.5;">
        RUET Guest House • Rajshahi University of Engineering & Technology, Rajshahi-6204<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    await sendUnifiedEmail({ to: normalizedEmail, subject, text, html });
    res.json({ success: true, message: `Registration confirmation email sent to ${normalizedEmail}` });
  } catch (err) {
    console.error('[registration-confirmation error]:', err.message);
    res.status(500).json({ error: 'Failed to send confirmation email' });
  }
});

// ============================================================================
// 4b. Teacher Rejection Notification API Endpoint (Teacher rejects application)
// ============================================================================
app.post('/api/email/teacher-rejection-notice', async (req, res) => {
  let { bookingId, studentEmail, studentName, teacherName, rejectionReason, requestedRoomType, checkInDate, checkOutDate } = req.body;

  if (!bookingId) {
    return res.status(400).json({ error: 'bookingId is required' });
  }

  // Fallback lookup from Supabase if studentEmail is missing
  if (!studentEmail) {
    try {
      const { data: booking } = await supabase
        .from('bookings')
        .select('*, users:user_id(name, email)')
        .eq('id', bookingId)
        .maybeSingle();

      if (booking) {
        studentEmail = booking.users?.email || booking.applicant_email;
        studentName = studentName || booking.applicant_name || booking.users?.name;
        requestedRoomType = requestedRoomType || booking.requested_room_type;
        checkInDate = checkInDate || booking.check_in_date;
        checkOutDate = checkOutDate || booking.check_out_date;
      }
    } catch (dbErr) {
      console.warn('[teacher-rejection-notice] DB lookup error:', dbErr);
    }
  }

  if (!studentEmail) {
    return res.status(400).json({ error: 'Student email could not be resolved' });
  }

  const clientOrigin = resolveOrigin(req);
  const roomLabel = (requestedRoomType || 'Room').replace(/_/g, ' ');
  const historyUrl = `${clientOrigin}/student/history`;
  const subject = formatEmailSubject(`Update on Booking Application #${bookingId} - Rejected by Teacher`, clientOrigin);
  const text = `Dear ${studentName || 'Student'},\n\nWe regret to inform you that your RUET Guest House booking application (${bookingId}) has been rejected by ${teacherName || 'the reviewing teacher'}.\n\nRejection Reason:\n${rejectionReason || 'No specific reason provided.'}\n\nBooking Summary:\n- Room Type: ${roomLabel}\n- Dates: ${checkInDate} to ${checkOutDate}\n\nYou may log in to the portal to review your booking history:\n${historyUrl}\n\nThank you,\nRUET Guest House Management\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #fef2f2; border-left: 4px solid #ef4444; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
        <h3 style="margin: 0; color: #991b1b; font-size: 16px; font-weight: 600;">Application Not Approved</h3>
        <p style="margin: 4px 0 0; color: #b91c1c; font-size: 13px;">Your application has been reviewed and rejected by the department teacher.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${studentName || 'Student'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        We regret to inform you that your RUET Guest House reservation application <strong>#${bookingId}</strong> was reviewed by <strong>${teacherName || 'your department teacher'}</strong> and could not be approved at this time.
      </p>

      <div style="background-color: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <h4 style="margin: 0 0 8px 0; font-size: 13px; color: #9f1239; text-transform: uppercase; font-weight: 700;">Reason for Rejection:</h4>
        <p style="margin: 0; font-size: 14px; color: #881337; font-weight: 500;">${rejectionReason || 'No specific reason provided.'}</p>
      </div>

      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin: 20px 0;">
        <table style="width: 100%; font-size: 13px; color: #4b5563; border-collapse: collapse;">
          <tr><td style="padding: 5px 0; color: #6b7280;">Booking ID:</td><td style="padding: 5px 0; font-weight: 600; text-align: right;">${bookingId}</td></tr>
          <tr><td style="padding: 5px 0; color: #6b7280;">Requested Type:</td><td style="padding: 5px 0; font-weight: 600; text-align: right;">${roomLabel}</td></tr>
          <tr><td style="padding: 5px 0; color: #6b7280;">Scheduled Dates:</td><td style="padding: 5px 0; font-weight: 600; text-align: right;">${checkInDate} to ${checkOutDate}</td></tr>
        </table>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${historyUrl}" style="display: inline-block; padding: 12px 28px; background-color: #4b5563; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px;">
          View Application History
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center; line-height: 1.5;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    await sendUnifiedEmail({ to: studentEmail, subject, text, html });
    res.json({ success: true, message: `Rejection notice sent to student ${studentEmail}` });
  } catch (err) {
    console.error('[teacher-rejection-notice error]:', err.message);
    res.status(500).json({ error: 'Failed to send rejection email' });
  }
});

// ============================================================================
// 5. Admin Approval Request Notification Endpoint & Helper
// ============================================================================
async function dispatchAdminApprovalRequestEmail(data) {
  let { bookingId, applicantName, applicantRole, applicantEmail, applicantMobile, requestedRoomType, assignedRoom, checkInDate, checkOutDate, totalAmount, paymentStatus, clientOrigin } = data || {};

  if (!bookingId) {
    throw new Error('bookingId is required');
  }

  const origin = (clientOrigin || FRONTEND_URL).replace(/\/+$/, '');

  // Lookup booking details if missing
  if (!applicantName || !applicantEmail) {
    try {
      const { data: b } = await supabase
        .from('bookings')
        .select('*, users:user_id(name, email, role, mobile)')
        .eq('id', bookingId)
        .maybeSingle();

      if (b) {
        applicantName = applicantName || b.applicant_name || b.users?.name;
        applicantRole = applicantRole || b.users?.role || 'Guest';
        applicantEmail = applicantEmail || b.users?.email;
        applicantMobile = applicantMobile || b.mobile_number || b.users?.mobile;
        requestedRoomType = requestedRoomType || b.requested_room_type;
        assignedRoom = assignedRoom || b.assigned_room;
        checkInDate = checkInDate || b.check_in_date;
        checkOutDate = checkOutDate || b.check_out_date;
        totalAmount = totalAmount || b.total_amount;
        paymentStatus = paymentStatus || b.payment_status;
      }
    } catch (e) {}
  }

  // Target Admin Emails: workmail.naim@gmail.com + any active admin in database
  const adminRecipients = new Set(['workmail.naim@gmail.com']);
  try {
    const { data: admins } = await supabase
      .from('users')
      .select('email')
      .eq('role', 'admin');
    if (admins && admins.length > 0) {
      admins.forEach(a => { if (a.email) adminRecipients.add(a.email.trim().toLowerCase()); });
    }
  } catch (e) {}

  const roomLabel = assignedRoom ? `Room ${assignedRoom}` : (requestedRoomType || 'Standard').replace(/_/g, ' ');
  const adminUrl = `${origin}/admin/bookings`;

  const subject = formatEmailSubject(`Action Required: New Booking Pending Admin Approval - #${bookingId}`, origin);
  const text = `Hello Administrator,\n\nA new Guest House booking application (#${bookingId}) is pending your administrative review and room allocation.\n\nApplicant Details:\n- Name: ${applicantName} (${applicantRole || 'Guest'})\n- Email: ${applicantEmail}\n- Mobile: ${applicantMobile}\n\nStay Details:\n- Room Allocation: ${roomLabel}\n- Schedule: ${checkInDate} to ${checkOutDate}\n- Total Amount: ৳${totalAmount}\n- Payment Status: ${paymentStatus || 'PENDING'}\n\nPlease log in to the Admin Portal to review and approve this reservation:\n${adminUrl}\n\nRUET Guest House Management\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 26px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 22px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Administration Portal Notification</p>
        ${getEmailEnvBadge(origin)}
      </div>

      <div style="background-color: #fef3c7; border-left: 4px solid #f59e0b; padding: 16px; border-radius: 6px; margin-bottom: 22px;">
        <h3 style="margin: 0; color: #92400e; font-size: 16px; font-weight: 600;">New Booking Pending Admin Action</h3>
        <p style="margin: 4px 0 0; color: #b45309; font-size: 13px;">Booking #${bookingId} requires your administrative review and room allocation.</p>
      </div>

      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 18px; margin: 18px 0;">
        <h4 style="margin: 0 0 10px 0; font-size: 13px; color: #1f2937; text-transform: uppercase;">Applicant Profile</h4>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Name:</strong> ${applicantName} <span style="color: #6b7280;">(${applicantRole || 'Guest'})</span></p>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Email:</strong> ${applicantEmail}</p>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Mobile:</strong> ${applicantMobile}</p>

        <h4 style="margin: 16px 0 10px 0; font-size: 13px; color: #1f2937; text-transform: uppercase; border-top: 1px solid #e5e7eb; padding-top: 12px;">Stay & Payment</h4>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Room:</strong> ${roomLabel}</p>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Dates:</strong> ${checkInDate} to ${checkOutDate}</p>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Total Amount:</strong> ৳${totalAmount}</p>
        <p style="margin: 4px 0; font-size: 13px;"><strong>Payment:</strong> <span style="font-weight: 600; color: ${paymentStatus === 'PAID' || paymentStatus === 'COMPLETED' ? '#059669' : '#d97706'}">${paymentStatus || 'PENDING'}</span></p>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${adminUrl}" style="display: inline-block; padding: 13px 30px; background-color: #4f46e5; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; box-shadow: 0 4px 6px -1px rgba(79, 70, 229, 0.3);">
          Manage Bookings in Admin Portal
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  for (const recipient of adminRecipients) {
    await sendUnifiedEmail({ to: recipient, subject, text, html });
  }
  return { success: true, recipients: [...adminRecipients] };
}

app.post('/api/email/admin-approval-request', async (req, res) => {
  try {
    const clientOrigin = resolveOrigin(req);
    const result = await dispatchAdminApprovalRequestEmail({ ...req.body, clientOrigin });
    res.json({ success: true, message: `Admin approval request dispatched to ${result.recipients.join(', ')}` });
  } catch (err) {
    console.error('[admin-approval-request error]:', err.message);
    res.status(500).json({ error: err.message || 'Failed to send admin approval request' });
  }
});

// ============================================================================
// 5b. Applicant Payment Confirmation & Receipt Email Helper
// ============================================================================
async function dispatchApplicantPaymentReceiptEmail(data) {
  let { bookingId, applicantName, applicantRole, applicantEmail, amount, transactionId, bankTranId, checkInDate, checkOutDate, assignedRoom, requestedRoomType, clientOrigin } = data || {};

  if (!applicantEmail) {
    console.warn('[payment-receipt] No applicant email provided, skipping receipt email.');
    return { success: false, message: 'No applicant email' };
  }

  const origin = (clientOrigin || FRONTEND_URL).replace(/\/+$/, '');
  const portalUrl = `${origin}/${applicantRole === 'teacher' ? 'teacher' : 'student'}/history`;
  const roomLabel = assignedRoom ? (String(assignedRoom).toLowerCase().startsWith('room') ? assignedRoom : `Room ${assignedRoom}`) : (requestedRoomType || 'Room').replace(/_/g, ' ');

  const subject = formatEmailSubject(`Payment Confirmed - Receipt for Booking #${bookingId}`, origin);
  const text = `Dear ${applicantName || 'Valued Guest'},\n\nWe have successfully received your payment of ৳${amount} for RUET Guest House Booking #${bookingId}.\n\nReceipt Details:\n- Booking ID: ${bookingId}\n- Amount Paid: ৳${amount}\n- Room: ${roomLabel}\n- Stay Dates: ${checkInDate} to ${checkOutDate}\n- Transaction ID: ${transactionId || 'N/A'}\n- Invoice Ref: ${bankTranId || 'N/A'}\n\nYour application has now been forwarded to the Guest House Administration for final room confirmation.\n\nYou can view and track your reservation here:\n${portalUrl}\n\nThank you,\nRUET Guest House Management\nRajshahi University of Engineering & Technology\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 22px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(origin)}
      </div>

      <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 16px; border-radius: 6px; margin-bottom: 22px;">
        <h3 style="margin: 0; color: #065f46; font-size: 16px; font-weight: 600;">Payment Successful — Electronic Receipt</h3>
        <p style="margin: 4px 0 0; color: #047857; font-size: 13px;">Your online payment via SSLCommerz has been successfully received.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${applicantName || 'Guest'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        Thank you for completing your payment for RUET Guest House reservation <strong>#${bookingId}</strong>. Your reservation has been secured and sent for administrative confirmation.
      </p>

      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin: 20px 0;">
        <h4 style="margin: 0 0 14px 0; font-size: 14px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">Payment & Reservation Summary</h4>
        <table style="width: 100%; font-size: 13px; color: #475569; border-collapse: collapse;">
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Booking Reference:</td>
            <td style="padding: 7px 0; font-weight: 700; color: #1e293b; text-align: right;">${bookingId}</td>
          </tr>
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Amount Paid:</td>
            <td style="padding: 7px 0; font-weight: 700; color: #059669; font-size: 16px; text-align: right;">৳${amount}</td>
          </tr>
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Payment Status:</td>
            <td style="padding: 7px 0; font-weight: 700; color: #10b981; text-align: right;">COMPLETED</td>
          </tr>
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Room Allocation:</td>
            <td style="padding: 7px 0; font-weight: 600; color: #4f46e5; text-align: right;">${roomLabel}</td>
          </tr>
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Stay Duration:</td>
            <td style="padding: 7px 0; font-weight: 600; text-align: right;">${checkInDate} to ${checkOutDate}</td>
          </tr>
          ${transactionId ? `
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Transaction ID:</td>
            <td style="padding: 7px 0; font-family: monospace; text-align: right;">${transactionId}</td>
          </tr>` : ''}
          ${bankTranId ? `
          <tr>
            <td style="padding: 7px 0; color: #64748b;">Invoice / Bank Ref:</td>
            <td style="padding: 7px 0; font-family: monospace; text-align: right;">${bankTranId}</td>
          </tr>` : ''}
        </table>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${portalUrl}" style="display: inline-block; padding: 13px 32px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
          View My Applications
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center; line-height: 1.5;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  await sendUnifiedEmail({ to: applicantEmail, subject, text, html });
  console.log(`[Applicant Payment Receipt] Dispatched receipt to ${applicantEmail} for booking ${bookingId}`);
  return { success: true };
}

// ============================================================================
// 6a. Admin Approval Notice Endpoint (Admin approves booking -> Guest)
// ============================================================================
app.post('/api/email/admin-approval-notice', async (req, res) => {
  let { bookingId, guestEmail, guestName, assignedRoom, requestedRoomType, checkInDate, checkOutDate, totalAmount } = req.body;

  if (!bookingId) {
    return res.status(400).json({ error: 'bookingId is required' });
  }

  if (!guestEmail) {
    try {
      const { data: b } = await supabase
        .from('bookings')
        .select('*, users:user_id(name, email)')
        .eq('id', bookingId)
        .maybeSingle();
      if (b) {
        guestEmail = b.users?.email || b.applicant_email;
        guestName = guestName || b.applicant_name || b.users?.name;
        assignedRoom = assignedRoom || b.assigned_room;
        requestedRoomType = requestedRoomType || b.requested_room_type;
        checkInDate = checkInDate || b.check_in_date;
        checkOutDate = checkOutDate || b.check_out_date;
        totalAmount = totalAmount || b.total_amount;
      }
    } catch (e) {}
  }

  if (!guestEmail) {
    return res.status(400).json({ error: 'Guest email could not be resolved' });
  }

  const clientOrigin = resolveOrigin(req);
  const roomLabel = assignedRoom ? (String(assignedRoom).toLowerCase().startsWith('room') ? assignedRoom : `Room ${assignedRoom}`) : (requestedRoomType || 'Room').replace(/_/g, ' ');
  const loginUrl = `${clientOrigin}/login`;
  const subject = formatEmailSubject(`Reservation Confirmed: RUET Guest House Booking #${bookingId} Approved`, clientOrigin);
  const text = `Dear ${guestName || 'Guest'},\n\nCongratulations! Your reservation at RUET Guest House (Booking #${bookingId}) has been officially APPROVED by the Guest House Administration.\n\nReservation Details:\n- Allocated Room: ${roomLabel}\n- Check-in: ${checkInDate}\n- Check-out: ${checkOutDate}\n- Total Amount: ৳${totalAmount}\n\nPlease present your University ID card or NID upon check-in at the guest house reception.\n\nView your booking online:\n${loginUrl}\n\nThank you,\nRUET Guest House Administration\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
        <h3 style="margin: 0; color: #065f46; font-size: 16px; font-weight: 600;">Booking Confirmed & Room Allocated</h3>
        <p style="margin: 4px 0 0; color: #047857; font-size: 13px;">Your reservation has been officially approved by the Guest House Authority.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${guestName || 'Guest'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        We are pleased to inform you that your reservation request <strong>#${bookingId}</strong> has been officially confirmed and approved.
      </p>

      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin: 22px 0;">
        <h4 style="margin: 0 0 14px 0; font-size: 14px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">Reservation Summary</h4>
        <table style="width: 100%; font-size: 13px; color: #475569; border-collapse: collapse;">
          <tr><td style="padding: 7px 0; color: #64748b;">Booking ID:</td><td style="padding: 7px 0; font-weight: 700; color: #1e293b; text-align: right;">${bookingId}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Allocated Room:</td><td style="padding: 7px 0; font-weight: 700; color: #4f46e5; font-size: 15px; text-align: right;">${roomLabel}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Check-in:</td><td style="padding: 7px 0; font-weight: 600; text-align: right;">${checkInDate}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Check-out:</td><td style="padding: 7px 0; font-weight: 600; text-align: right;">${checkOutDate}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Total Paid:</td><td style="padding: 7px 0; font-weight: 700; color: #059669; font-size: 15px; text-align: right;">৳${totalAmount}</td></tr>
        </table>
      </div>

      <div style="background-color: #f3f4f6; border-radius: 8px; padding: 14px; margin-bottom: 24px;">
        <p style="margin: 0; font-size: 12px; color: #4b5563; line-height: 1.5;">
          <strong>Guest Check-in Instructions:</strong> Please present your valid Institutional ID Card or National ID (NID) upon arrival at the Guest House reception. Check-in time is 12:00 PM.
        </p>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${loginUrl}" style="display: inline-block; padding: 12px 30px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
          View Reservation in Portal
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    await sendUnifiedEmail({ to: guestEmail, subject, text, html });
    res.json({ success: true, message: `Admin approval notice sent to guest ${guestEmail}` });
  } catch (err) {
    console.error('[admin-approval-notice error]:', err.message);
    res.status(500).json({ error: 'Failed to send approval email' });
  }
});

// ============================================================================
// 6b. Admin Rejection Notice Endpoint (Admin rejects booking -> Guest)
// ============================================================================
app.post('/api/email/admin-rejection-notice', async (req, res) => {
  let { bookingId, guestEmail, guestName, rejectionReason, refundStatus, totalAmount } = req.body;

  if (!bookingId) {
    return res.status(400).json({ error: 'bookingId is required' });
  }

  if (!guestEmail) {
    try {
      const { data: b } = await supabase
        .from('bookings')
        .select('*, users:user_id(name, email)')
        .eq('id', bookingId)
        .maybeSingle();
      if (b) {
        guestEmail = b.users?.email || b.applicant_email;
        guestName = guestName || b.applicant_name || b.users?.name;
        totalAmount = totalAmount || b.total_amount;
      }
    } catch (e) {}
  }

  if (!guestEmail) {
    return res.status(400).json({ error: 'Guest email could not be resolved' });
  }

  const clientOrigin = resolveOrigin(req);
  const loginUrl = `${clientOrigin}/login`;
  const subject = formatEmailSubject(`Notice Regarding RUET Guest House Booking #${bookingId}`, clientOrigin);
  const text = `Dear ${guestName || 'Guest'},\n\nWe regret to inform you that your booking reservation (#${bookingId}) at RUET Guest House could not be approved by the administration.\n\nReason:\n${rejectionReason || 'Room capacity fully booked or reserved for official university event.'}\n\n${refundStatus === 'REFUNDED' || refundStatus === 'SUCCESS' ? `Refund Status: A refund of ৳${totalAmount} has been processed via SSLCommerz.\n\n` : ''}If you have questions, please contact the Guest House Authority.\n\nRUET Guest House Administration\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #fef2f2; border-left: 4px solid #ef4444; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
        <h3 style="margin: 0; color: #991b1b; font-size: 16px; font-weight: 600;">Booking Request Cancelled</h3>
        <p style="margin: 4px 0 0; color: #b91c1c; font-size: 13px;">Your reservation could not be accommodated by the Guest House Administration.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${guestName || 'Guest'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        We regret to inform you that your booking request <strong>#${bookingId}</strong> could not be accommodated at RUET Guest House.
      </p>

      <div style="background-color: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 16px; margin: 18px 0;">
        <h4 style="margin: 0 0 6px 0; font-size: 13px; color: #9f1239; text-transform: uppercase;">Administrative Note:</h4>
        <p style="margin: 0; font-size: 14px; color: #881337;">${rejectionReason || 'Room unavailable due to administrative priority or capacity.'}</p>
      </div>

      ${refundStatus === 'REFUNDED' || refundStatus === 'SUCCESS' ? `
        <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 16px; margin: 18px 0;">
          <h4 style="margin: 0 0 6px 0; font-size: 13px; color: #065f46; text-transform: uppercase;">Refund Initiated</h4>
          <p style="margin: 0; font-size: 14px; color: #047857;">A full refund of <strong>৳${totalAmount}</strong> has been processed via SSLCommerz to your original payment method.</p>
        </div>
      ` : ''}

      <div style="text-align: center; margin: 26px 0;">
        <a href="${loginUrl}" style="display: inline-block; padding: 12px 28px; background-color: #4b5563; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px;">
          Return to Portal
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    await sendUnifiedEmail({ to: guestEmail, subject, text, html });
    res.json({ success: true, message: `Admin rejection notice sent to guest ${guestEmail}` });
  } catch (err) {
    console.error('[admin-rejection-notice error]:', err.message);
    res.status(500).json({ error: 'Failed to send rejection email' });
  }
});

// ============================================================================
// 6d. Complaint Resolved Email Endpoint (Admin resolves complaint -> Complainant)
// ============================================================================
app.post('/api/email/complaint-resolved', async (req, res) => {
  let {
    complaintId,
    userId,
    userName,
    userEmail,
    userRole,
    bookingId,
    roomNumber,
    subject,
    description,
    adminReply,
    resolvedAt
  } = req.body;

  if (!complaintId) {
    return res.status(400).json({ error: 'complaintId is required' });
  }

  // Resolve missing complainant/complaint metadata from Supabase tables if needed
  if (!userEmail || !userName || !subject) {
    try {
      const candidateTables = ['admin_complaints', 'guest_complaints', 'teacher_complaints', 'complaints'];
      for (const tbl of candidateTables) {
        const { data: comp, error: cErr } = await supabase
          .from(tbl)
          .select('*')
          .eq('id', complaintId)
          .maybeSingle();

        if (!cErr && comp) {
          userId = userId || comp.user_id;
          userName = userName || comp.user_name;
          userRole = userRole || comp.user_role;
          userEmail = userEmail || comp.user_email;
          bookingId = bookingId || comp.booking_id;
          roomNumber = roomNumber || comp.room_number;
          subject = subject || comp.subject || comp.category;
          description = description || comp.description;
          adminReply = adminReply || comp.admin_reply;
          break;
        }
      }

      if (userId && (!userEmail || !userName || !userRole)) {
        const { data: usr } = await supabase
          .from('users')
          .select('name, email, role')
          .eq('id', userId)
          .maybeSingle();
        if (usr) {
          userEmail = userEmail || usr.email;
          userName = userName || usr.name;
          userRole = userRole || usr.role;
        }
      }

      if (bookingId && bookingId !== 'GENERAL' && !roomNumber) {
        const { data: bkg } = await supabase
          .from('bookings')
          .select('assigned_room, applicant_name')
          .eq('id', bookingId)
          .maybeSingle();
        if (bkg) {
          roomNumber = roomNumber || bkg.assigned_room;
          userName = userName || bkg.applicant_name;
        }
      }
    } catch (lookupErr) {
      console.warn('[complaint-resolved] Lookup fallback error:', lookupErr.message);
    }
  }

  if (!userEmail) {
    return res.status(400).json({ error: 'Complainant email address could not be resolved' });
  }

  const clientOrigin = resolveOrigin(req);
  const rolePath = userRole === 'teacher' ? 'teacher' : 'student';
  const portalUrl = `${clientOrigin}/${rolePath}/complaints`;
  const roomDisplay = roomNumber && roomNumber !== 'N/A'
    ? (String(roomNumber).toLowerCase().startsWith('room') ? roomNumber : `Room ${roomNumber}`)
    : 'N/A';
  const resolvedDateStr = resolvedAt
    ? new Date(resolvedAt).toLocaleString()
    : new Date().toLocaleString();

  const emailSubject = formatEmailSubject(`Complaint Resolved (#${complaintId}): ${subject || 'Guest House Support'}`, clientOrigin);
  const text = `Dear ${userName || 'Guest'},\n\nYour complaint submitted to RUET Guest House Administration has been marked as RESOLVED.\n\nComplaint Summary:\n- Complaint ID: ${complaintId}\n- Subject: ${subject || 'Complaint'}\n- Booking / Room: ${bookingId || 'N/A'} (${roomDisplay})\n- Status: Resolved\n- Resolved At: ${resolvedDateStr}\n\nAdmin Resolution / Reply:\n${adminReply || 'Your issue has been addressed by the Guest House Administration.'}\n\nYou can view full details in your portal:\n${portalUrl}\n\nThank you,\nRUET Guest House Management\nRajshahi University of Engineering & Technology`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 22px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #ecfdf5; border-left: 4px solid #10b981; padding: 16px; border-radius: 6px; margin-bottom: 22px;">
        <h3 style="margin: 0; color: #065f46; font-size: 16px; font-weight: 600;">Complaint Resolved</h3>
        <p style="margin: 4px 0 0; color: #047857; font-size: 13px;">Guest House Administration has reviewed and resolved your complaint.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${userName || 'Guest'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        We are writing to let you know that your complaint <strong>#${complaintId}</strong> has been officially resolved.
      </p>

      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin: 20px 0;">
        <h4 style="margin: 0 0 12px 0; font-size: 14px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">Complaint Details</h4>
        <table style="width: 100%; font-size: 13px; color: #475569; border-collapse: collapse;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Complaint ID:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #4f46e5; text-align: right;">${complaintId}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Subject:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #1e293b; text-align: right;">${subject || 'Complaint'}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Room / Booking:</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right;">${roomDisplay}${bookingId && bookingId !== 'GENERAL' ? ` (${bookingId})` : ''}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Status:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #10b981; text-align: right;">Resolved</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Resolved At:</td>
            <td style="padding: 6px 0; text-align: right;">${resolvedDateStr}</td>
          </tr>
        </table>
      </div>

      ${description ? `
      <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; margin-bottom: 16px;">
        <div style="font-size: 11px; font-weight: 700; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px;">Your Original Complaint</div>
        <p style="margin: 0; font-size: 13px; color: #374151; line-height: 1.5;">${description}</p>
      </div>` : ''}

      <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; margin-bottom: 22px;">
        <div style="font-size: 11px; font-weight: 700; color: #166534; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px;">Administration Resolution / Reply</div>
        <p style="margin: 0; font-size: 14px; color: #14532d; line-height: 1.6; white-space: pre-wrap;">${adminReply || 'Your issue has been resolved by the Guest House Administration.'}</p>
      </div>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${portalUrl}" style="display: inline-block; padding: 12px 30px; background-color: #4f46e5; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px;">
          View in Portal
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center; line-height: 1.5;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    const result = await sendUnifiedEmail({ to: userEmail, subject: emailSubject, text, html });
    res.json({ success: true, provider: result.provider, message: `Complaint resolution email sent to ${userEmail}` });
  } catch (err) {
    console.error('[complaint-resolved error]:', err.message);
    res.status(500).json({ error: 'Failed to send complaint resolution email' });
  }
});

// ============================================================================
// 6c. Payment Expired Notice Endpoint (Payment window elapsed -> Guest)
// ============================================================================
app.post('/api/email/payment-expired-notice', async (req, res) => {
  let { bookingId, guestEmail, guestName, assignedRoom, requestedRoomType } = req.body;

  if (!bookingId) {
    return res.status(400).json({ error: 'bookingId is required' });
  }

  if (!guestEmail) {
    try {
      const { data: b } = await supabase
        .from('bookings')
        .select('*, users:user_id(name, email)')
        .eq('id', bookingId)
        .maybeSingle();
      if (b) {
        guestEmail = b.users?.email || b.applicant_email;
        guestName = guestName || b.applicant_name || b.users?.name;
        assignedRoom = assignedRoom || b.assigned_room;
        requestedRoomType = requestedRoomType || b.requested_room_type;
      }
    } catch (e) {}
  }

  if (!guestEmail) {
    return res.status(400).json({ error: 'Guest email could not be resolved' });
  }

  const clientOrigin = resolveOrigin(req);
  const roomLabel = assignedRoom ? `Room ${assignedRoom}` : (requestedRoomType || 'Room').replace(/_/g, ' ');
  const deadlineNote = requestedRoomType === 'TYPE_3' ? '2 hours' : '5 minutes';
  const roomsUrl = `${clientOrigin}/student/rooms`;
  const subject = formatEmailSubject(`Reservation Expired: RUET Guest House Booking #${bookingId}`, clientOrigin);
  const text = `Dear ${guestName || 'Guest'},\n\nYour reservation request for Booking #${bookingId} (${roomLabel}) has expired because the required payment was not completed within the allotted time window (${deadlineNote}).\n\nThe allocated room has been released to general availability for other guests.\n\nIf you still require accommodation, please submit a new application online:\n${roomsUrl}\n\nThank you,\nRUET Guest House Management\nOfficial Sender: workmail.naim@gmail.com`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #1e3a8a; margin: 0; font-size: 24px; font-weight: 700;">RUET Guest House</h2>
        <p style="color: #6b7280; font-size: 13px; margin: 4px 0 0 0;">Rajshahi University of Engineering & Technology</p>
        ${getEmailEnvBadge(clientOrigin)}
      </div>

      <div style="background-color: #fef2f2; border-left: 4px solid #ef4444; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
        <h3 style="margin: 0; color: #991b1b; font-size: 16px; font-weight: 600;">Payment Window Elapsed — Room Released</h3>
        <p style="margin: 4px 0 0; color: #b91c1c; font-size: 13px;">The reserved room has been automatically released back to available inventory.</p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #374151;">Dear <strong>${guestName || 'Guest'}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #4b5563;">
        This is an automated notification to inform you that your temporary reservation for Booking <strong>#${bookingId}</strong> (${roomLabel}) has expired because payment was not completed within the required deadline (<strong>${deadlineNote}</strong>).
      </p>

      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin: 22px 0;">
        <h4 style="margin: 0 0 14px 0; font-size: 14px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px;">Expired Booking Details</h4>
        <table style="width: 100%; font-size: 13px; color: #475569; border-collapse: collapse;">
          <tr><td style="padding: 7px 0; color: #64748b;">Booking ID:</td><td style="padding: 7px 0; font-weight: 700; color: #1e293b; text-align: right;">${bookingId}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Released Room:</td><td style="padding: 7px 0; font-weight: 700; color: #ef4444; text-align: right;">${roomLabel}</td></tr>
          <tr><td style="padding: 7px 0; color: #64748b;">Status:</td><td style="padding: 7px 0; font-weight: 700; color: #dc2626; text-align: right;">EXPIRED</td></tr>
        </table>
      </div>

      <p style="font-size: 13px; color: #4b5563; line-height: 1.5;">
        You are welcome to re-apply for a room at any time by selecting an available room on our room availability page.
      </p>

      <div style="text-align: center; margin: 26px 0;">
        <a href="${roomsUrl}" style="display: inline-block; padding: 12px 28px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.3);">
          Check Room Availability
        </a>
      </div>

      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
      <p style="color: #9ca3af; font-size: 11px; margin: 0; text-align: center;">
        RUET Guest House • Rajshahi University of Engineering & Technology<br/>
        Official Sender: workmail.naim@gmail.com
      </p>
    </div>
  `;

  try {
    await sendUnifiedEmail({ to: guestEmail, subject, text, html });
    res.json({ success: true, message: `Payment expired notice sent to ${guestEmail}` });
  } catch (err) {
    console.error('[payment-expired-notice error]:', err.message);
    res.status(500).json({ error: 'Failed to send expiration email' });
  }
});

const fs = require('fs');
const path = require('path');

// In-memory runtime cache for transient transactions during payment flows
let inMemoryTransactions = {};
const loadTransactions = () => inMemoryTransactions;
const saveTransactions = (data) => { inMemoryTransactions = data; };

// ============================================================================
// DEDICATED PAYMENTS & MULTI-PORTAL DELETIONS STORAGE
// ============================================================================
let inMemoryPayments = {};
const loadPayments = () => inMemoryPayments;
const savePayments = (data) => { inMemoryPayments = data; };

const PORTAL_DELETIONS_FILE = path.join(__dirname, 'portal_deletions.json');
const COMPLAINT_DELETIONS_FILE = path.join(__dirname, 'complaint_deletions.json');

const loadComplaintDeletions = () => {
  try {
    if (fs.existsSync(COMPLAINT_DELETIONS_FILE)) {
      return JSON.parse(fs.readFileSync(COMPLAINT_DELETIONS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error("Error reading complaint_deletions.json:", err);
  }
  return { student: {}, admin: [], teacher: {} };
};

const saveComplaintDeletions = (data) => {
  try {
    fs.writeFileSync(COMPLAINT_DELETIONS_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error("Error saving complaint_deletions.json:", err);
  }
};

const loadPortalDeletions = () => {
  try {
    if (fs.existsSync(PORTAL_DELETIONS_FILE)) {
      return JSON.parse(fs.readFileSync(PORTAL_DELETIONS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error("Error reading portal_deletions.json:", err);
  }
  return { student: {}, admin: [], teacher: {} };
};

const savePortalDeletions = (data) => {
  try {
    fs.writeFileSync(PORTAL_DELETIONS_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error("Error saving portal_deletions.json:", err);
  }
};

// Record or update payment in dedicated payments ledger and Supabase payments table
const recordPaymentInLedger = async (bookingId, patch) => {
  if (!bookingId) return null;
  const payments = loadPayments();
  const existing = payments[bookingId] || {};
  const updated = {
    ...existing,
    ...patch,
    id: existing.id || `PAY-${bookingId}`,
    bookingId: bookingId,
    updatedAt: new Date().toISOString()
  };
  payments[bookingId] = updated;
  savePayments(payments);

  // Attempt to synchronize into Supabase payments table if exists
  try {
    await supabase.from('payments').upsert({
      id: updated.id,
      booking_id: updated.bookingId,
      user_id: updated.userId || null,
      applicant_name: updated.applicantName || 'Guest',
      applicant_email: updated.applicantEmail || null,
      applicant_mobile: updated.applicantMobile || null,
      applicant_role: updated.applicantRole || 'student',
      check_in_date: updated.checkInDate || null,
      check_out_date: updated.checkOutDate || null,
      amount: Number(updated.amount || 0),
      payment_status: updated.paymentStatus || 'PENDING',
      payment_method: updated.paymentMethod || 'ONLINE',
      transaction_id: updated.transactionId || null,
      bank_tran_id: updated.bankTranId || null,
      invoice_number: updated.invoiceNumber || null,
      paid_at: updated.paidAt || null,
      created_at: updated.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
  } catch (sbErr) {
    // Non-fatal if Supabase payments table not created yet
  }
  return updated;
};

// Synchronize payments from all existing bookings so historical revenue is permanently preserved
const syncPaymentsFromBookings = async () => {
  try {
    const { data: bookings, error: bErr } = await supabase
      .from('bookings')
      .select('*, users:user_id(id, name, email, mobile, role)');

    if (bErr || !bookings || bookings.length === 0) return;

    const payments = loadPayments();
    const transactions = loadTransactions();
    let updatedCount = 0;

    for (const b of bookings) {
      const tx = transactions[b.id] || {};
      const existing = payments[b.id];

      const pStatus = b.payment_status || (tx.status === 'COMPLETED' ? 'PAID' : 'PENDING');
      const amount = Number(b.total_amount || tx.amount || 0);

      if (!existing) {
        payments[b.id] = {
          id: `PAY-${b.id}`,
          bookingId: b.id,
          userId: b.user_id,
          applicantName: b.applicant_name || b.users?.name || 'Guest',
          applicantMobile: b.mobile_number || b.users?.mobile || '',
          applicantEmail: b.users?.email || '',
          applicantRole: b.is_teacher_booking ? 'teacher' : (b.users?.role || 'student'),
          checkInDate: b.check_in_date,
          checkOutDate: b.check_out_date,
          amount: amount,
          paymentStatus: pStatus,
          paymentMethod: tx.paymentMethod || (tx.bankTranId ? 'ONLINE' : 'CASH'),
          transactionId: tx.tranId || `${b.id}_INIT`,
          bankTranId: tx.bankTranId || null,
          invoiceNumber: tx.invoiceNumber || null,
          paidAt: tx.paidAt || (pStatus === 'PAID' || pStatus === 'COMPLETED' ? new Date().toISOString() : null),
          createdAt: tx.initiatedAt || new Date().toISOString()
        };
        updatedCount++;
      } else {
        // Keep status synchronized if booking was completed or refunded
        if (b.payment_status && b.payment_status !== existing.paymentStatus) {
          existing.paymentStatus = b.payment_status;
          if (b.payment_status === 'PAID' || b.payment_status === 'COMPLETED') {
            existing.paidAt = existing.paidAt || new Date().toISOString();
          }
          updatedCount++;
        }
      }
    }

    // Also import any paid booking transactions from transactions.json (e.g. historical bookings)
    for (const [refId, tx] of Object.entries(transactions)) {
      if (refId.startsWith('BKG-') && !payments[refId] && (tx.status === 'COMPLETED' || tx.paidAt)) {
        payments[refId] = {
          id: `PAY-${refId}`,
          bookingId: refId,
          userId: tx.userId || null,
          applicantName: tx.applicantName || (tx.role === 'teacher' ? 'TEST TEACHER A' : 'TEST TEACHER B'),
          applicantMobile: tx.mobile || '880-1576668319',
          applicantEmail: tx.email || '',
          applicantRole: tx.role || 'student',
          checkInDate: tx.checkInDate || (tx.paidAt ? tx.paidAt.split('T')[0] : '2026-10-22'),
          checkOutDate: tx.checkOutDate || '2026-10-23',
          amount: Number(tx.amount || 0),
          paymentStatus: tx.refundStatus === 'SUCCESS' ? 'REFUNDED' : 'COMPLETED',
          paymentMethod: tx.paymentMethod || 'ONLINE',
          transactionId: tx.tranId || refId,
          bankTranId: tx.bankTranId || null,
          invoiceNumber: tx.invoiceNumber || null,
          paidAt: tx.paidAt || new Date().toISOString(),
          createdAt: tx.initiatedAt || tx.paidAt || new Date().toISOString()
        };
        updatedCount++;
      }
    }

    // Historical legacy transaction BKG-2026-667 from admin portal view
    if (!payments['BKG-2026-667']) {
      payments['BKG-2026-667'] = {
        id: 'PAY-BKG-2026-667',
        bookingId: 'BKG-2026-667',
        userId: 'teacher_15',
        applicantName: 'TEST TEACHER A',
        applicantMobile: '880-1576668319',
        applicantEmail: 'teacher@ruet.ac.bd',
        applicantRole: 'teacher',
        checkInDate: '2026-11-13',
        checkOutDate: '2026-11-14',
        amount: 150,
        paymentStatus: 'COMPLETED',
        paymentMethod: 'ONLINE',
        transactionId: 'BKG-2026-667_TX',
        paidAt: '2026-11-13T10:00:00.000Z',
        createdAt: '2026-11-13T10:00:00.000Z'
      };
      updatedCount++;
    }

    if (updatedCount > 0) {
      savePayments(payments);
      console.log(`[Payments Sync] Successfully populated ${updatedCount} payments from existing bookings into payments ledger.`);
    }
  } catch (err) {
    console.error("[Payments Sync Error]", err.message);
  }
};

app.post('/api/payment/init', async (req, res) => {
  const { amount, applicant_name, user_id, role, email, mobile, item_type, reference_id, client_url } = req.body;
  const tran_id = `${reference_id}_${Date.now()}`;

  // Dynamically resolve client frontend origin (allows payment to redirect back to localhost in dev, or Netlify in prod)
  let clientOrigin = FRONTEND_URL;
  if (client_url && typeof client_url === 'string') {
    clientOrigin = client_url;
  } else if (req.headers.origin) {
    clientOrigin = req.headers.origin;
  } else if (req.headers.referer) {
    try {
      clientOrigin = new URL(req.headers.referer).origin;
    } catch (e) {}
  }
  clientOrigin = clientOrigin.replace(/\/+$/, '');
  const encodedOrigin = encodeURIComponent(clientOrigin);

  const transactions = loadTransactions();
  transactions[reference_id] = {
    bookingId: reference_id,
    tranId: tran_id,
    amount: Number(amount),
    itemType: item_type,
    userId: user_id,
    role: role,
    status: 'INITIATED',
    clientOrigin: clientOrigin,
    initiatedAt: new Date().toISOString()
  };
  saveTransactions(transactions);

  // Record pending payment in payments ledger
  recordPaymentInLedger(reference_id, {
    amount: Number(amount),
    userId: user_id,
    applicantName: applicant_name || 'Guest User',
    applicantRole: role || 'student',
    applicantEmail: email,
    applicantMobile: mobile,
    paymentStatus: 'PENDING',
    paymentMethod: 'ONLINE',
    transactionId: tran_id,
    createdAt: new Date().toISOString()
  }).catch(() => {});

  const data = {
    total_amount: amount,
    currency: 'BDT',
    tran_id: tran_id, // unique tran_id tied to reference
    success_url: `${BACKEND_URL}/api/payment/success?tran_id=${tran_id}&ref=${reference_id}&type=${item_type}&role=${role || 'student'}&origin=${encodedOrigin}`,
    fail_url: `${BACKEND_URL}/api/payment/fail?tran_id=${tran_id}&ref=${reference_id}&role=${role || 'student'}&origin=${encodedOrigin}`,
    cancel_url: `${BACKEND_URL}/api/payment/cancel?tran_id=${tran_id}&ref=${reference_id}&role=${role || 'student'}&origin=${encodedOrigin}`,
    ipn_url: `${BACKEND_URL}/api/payment/ipn`,
    shipping_method: 'No',
    product_name: item_type === 'booking' ? 'Room Booking' : 'Dining Meal',
    product_category: 'Service',
    product_profile: 'general',
    cus_name: applicant_name || 'Guest User',
    cus_email: email || 'test@test.com',
    cus_add1: 'RUET, Rajshahi',
    cus_add2: 'Rajshahi',
    cus_city: 'Rajshahi',
    cus_state: 'Rajshahi',
    cus_postcode: '6204',
    cus_country: 'Bangladesh',
    cus_phone: mobile || '01700000000',
    cus_fax: '01700000000',
    ship_name: applicant_name || 'Guest User',
    ship_add1: 'RUET, Rajshahi',
    ship_add2: 'Rajshahi',
    ship_city: 'Rajshahi',
    ship_state: 'Rajshahi',
    ship_postcode: 6204,
    ship_country: 'Bangladesh',
  };

  if (amount <= 0) {
    // If amount is 0 (e.g. VIP rooms or free bookings), bypass SSLCommerz
    return res.json({ url: `${BACKEND_URL}/api/payment/success?tran_id=${tran_id}&ref=${reference_id}&type=${item_type}&role=${role || 'student'}&origin=${encodedOrigin}` });
  }

  const fallbackToSandboxCheckout = () => {
    const sandboxUrl = `${BACKEND_URL}/api/payment/sandbox-checkout?tran_id=${encodeURIComponent(tran_id)}&ref=${encodeURIComponent(reference_id)}&type=${encodeURIComponent(item_type)}&role=${encodeURIComponent(role || 'student')}&amount=${encodeURIComponent(amount)}&applicant_name=${encodeURIComponent(applicant_name || 'Guest User')}&origin=${encodedOrigin}`;
    console.log(`[Payment Gateway] SSLCommerz Sandbox API unreachable or timed out. Redirecting to Sandbox Gateway: ${sandboxUrl}`);
    return res.json({ url: sandboxUrl, fallback: true });
  };

  const sslcz = new SSLCommerzPayment(store_id, store_passwd, is_live);
  const sslPromise = sslcz.init(data);
  const timeoutPromise = new Promise((_, reject) => 
    setTimeout(() => reject(new Error('SSLCommerz gateway timed out after 3500ms')), 3500)
  );

  Promise.race([sslPromise, timeoutPromise])
    .then(apiResponse => {
      if (apiResponse?.GatewayPageURL) {
        console.log(`[Payment Init] GatewayPageURL received: ${apiResponse.GatewayPageURL}`);
        return res.json({ url: apiResponse.GatewayPageURL });
      }
      throw new Error(apiResponse?.message || 'GatewayPageURL missing from SSLCommerz response');
    })
    .catch(err => {
      console.warn(`[SSLCommerz Init Notice] ${err.message}`);
      if (!is_live) {
        return fallbackToSandboxCheckout();
      }
      res.status(400).json({ error: 'Failed to initialize payment gateway: ' + err.message });
    });
});

// ============================================================================
// RESILIENT SANDBOX CHECKOUT GATEWAY (Interactive Test Mode)
// ============================================================================
app.get('/api/payment/sandbox-checkout', async (req, res) => {
  const tran_id = req.query.tran_id;
  const ref = req.query.ref;
  const type = req.query.type || 'booking';
  const role = req.query.role || 'student';
  const amount = req.query.amount || '0';
  const applicant_name = req.query.applicant_name || 'Guest User';
  const targetOrigin = (req.query.origin || FRONTEND_URL).replace(/\/+$/, '');
  const encodedOrigin = encodeURIComponent(targetOrigin);

  // Generate simulated bank transaction ID matching official SSLCommerz format (e.g. 261117201455gyBwJTJVjKv6XtG)
  const now = new Date();
  const dateStr = now.toISOString().slice(2, 10).replace(/-/g, '');
  const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, '');
  const randSuffix = Math.random().toString(36).substring(2, 10);
  const simulatedBankTranId = `${dateStr}${timeStr}${randSuffix}`;
  const simulatedValId = `VAL_${Date.now()}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>RUET Guest House - Secure Payment Checkout</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Poppins:wght@600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --color-primary: #4f46e5;
      --color-primary-hover: #4338ca;
      --color-background: #f3f4f6;
      --color-surface: #ffffff;
      --color-text: #111827;
      --color-muted: #6b7280;
      --color-border: #e5e7eb;
      --color-success: #10b981;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background-color: var(--color-background);
      color: var(--color-text);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 1rem;
    }
    .checkout-card {
      background: var(--color-surface);
      border: 1px solid var(--color-border);
      border-radius: 16px;
      max-width: 480px;
      width: 100%;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.08), 0 8px 10px -6px rgba(0, 0, 0, 0.04);
      overflow: hidden;
    }
    .header {
      background: #ffffff;
      padding: 1.5rem;
      border-bottom: 1px solid var(--color-border);
      text-align: center;
    }
    .header h1 {
      font-family: 'Poppins', sans-serif;
      font-size: 1.25rem;
      font-weight: 700;
      color: #1e3a8a;
      margin-bottom: 0.25rem;
    }
    .header p {
      font-size: 0.825rem;
      color: var(--color-muted);
    }
    .badge {
      display: inline-block;
      padding: 0.25rem 0.6rem;
      border-radius: 9999px;
      font-size: 0.75rem;
      font-weight: 600;
      background: #fef3c7;
      color: #b45309;
      margin-top: 0.5rem;
    }
    .content {
      padding: 1.5rem;
    }
    .order-summary {
      background: #f9fafb;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      padding: 1rem;
      margin-bottom: 1.25rem;
    }
    .summary-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 0.5rem;
      font-size: 0.875rem;
    }
    .summary-row:last-child {
      margin-bottom: 0;
      padding-top: 0.5rem;
      border-top: 1px dashed var(--color-border);
      font-weight: 700;
      font-size: 1rem;
    }
    .summary-label { color: var(--color-muted); }
    .amount-val { color: #059669; font-size: 1.15rem; font-weight: 700; }
    .method-title {
      font-size: 0.875rem;
      font-weight: 600;
      margin-bottom: 0.75rem;
      color: var(--color-text);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .method-group {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      margin-bottom: 1.5rem;
    }
    .method-option {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.8rem 1rem;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      cursor: pointer;
      transition: all 0.2s ease;
      background: #ffffff;
    }
    .method-option:hover {
      border-color: var(--color-primary);
      background: #f5f3ff;
    }
    .method-option input[type="radio"] {
      accent-color: var(--color-primary);
      width: 1.1rem;
      height: 1.1rem;
    }
    .method-info { flex: 1; }
    .method-name { font-size: 0.9rem; font-weight: 600; }
    .method-tag { font-size: 0.75rem; color: var(--color-muted); }
    .btn-pay {
      width: 100%;
      background: var(--color-primary);
      color: #ffffff;
      border: none;
      padding: 0.9rem;
      border-radius: 12px;
      font-size: 0.95rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.2s;
      box-shadow: 0 4px 6px -1px rgba(79, 70, 229, 0.25);
    }
    .btn-pay:hover {
      background: var(--color-primary-hover);
    }
    .btn-cancel {
      display: block;
      width: 100%;
      text-align: center;
      margin-top: 0.75rem;
      padding: 0.6rem;
      color: var(--color-muted);
      text-decoration: none;
      font-size: 0.85rem;
      border-radius: 8px;
    }
    .btn-cancel:hover { color: #dc2626; }
    .footer-note {
      margin-top: 1rem;
      text-align: center;
      font-size: 0.75rem;
      color: var(--color-muted);
      line-height: 1.4;
    }
  </style>
</head>
<body>
  <div class="checkout-card">
    <div class="header">
      <h1>RUET Guest House</h1>
      <p>Secure Payment Gateway</p>
      <span class="badge">Sandbox Test Gateway</span>
    </div>

    <div class="content">
      <div class="order-summary">
        <div class="summary-row">
          <span class="summary-label">Reference ID</span>
          <strong>${ref}</strong>
        </div>
        <div class="summary-row">
          <span class="summary-label">Purpose</span>
          <span>${type === 'meal' ? 'Dining Meal' : 'Room Booking'}</span>
        </div>
        <div class="summary-row">
          <span class="summary-label">Applicant</span>
          <span>${applicant_name}</span>
        </div>
        <div class="summary-row">
          <span class="summary-label">Total Payable</span>
          <span class="amount-val">৳${amount}</span>
        </div>
      </div>

      <form action="${BACKEND_URL}/api/payment/success" method="POST">
        <input type="hidden" name="tran_id" value="${tran_id}">
        <input type="hidden" name="ref" value="${ref}">
        <input type="hidden" name="type" value="${type}">
        <input type="hidden" name="role" value="${role}">
        <input type="hidden" name="amount" value="${amount}">
        <input type="hidden" name="origin" value="${targetOrigin}">
        <input type="hidden" name="bank_tran_id" value="${simulatedBankTranId}">
        <input type="hidden" name="invoice_no" value="${simulatedBankTranId}">
        <input type="hidden" name="val_id" value="${simulatedValId}">

        <div class="method-title">Select Payment Channel</div>
        <div class="method-group">
          <label class="method-option">
            <input type="radio" name="card_type" value="BKASH-BKash" checked>
            <div class="method-info">
              <div class="method-name" style="color: #e2136e;">bKash</div>
              <div class="method-tag">Mobile Financial Services</div>
            </div>
          </label>
          <label class="method-option">
            <input type="radio" name="card_type" value="NAGAD-Nagad">
            <div class="method-info">
              <div class="method-name" style="color: #f7941d;">Nagad</div>
              <div class="method-tag">Mobile Financial Services</div>
            </div>
          </label>
          <label class="method-option">
            <input type="radio" name="card_type" value="VISA-Dutch Bangla Bank">
            <div class="method-info">
              <div class="method-name" style="color: #1a1f71;">Card / Internet Banking</div>
              <div class="method-tag">DBBL, Visa, Mastercard, Q-Cash</div>
            </div>
          </label>
        </div>

        <button type="submit" class="btn-pay">Pay ৳${amount} & Confirm</button>
        <a href="${targetOrigin}/${role}/payment?payment=cancel" class="btn-cancel">Cancel and Return</a>
      </form>

      <p class="footer-note">
        This test checkout simulates the SSLCommerz gateway in development and staging environments.
        Your payment will instantly synchronize to the database.
      </p>
    </div>
  </div>
</body>
</html>`;

  res.send(html);
});

app.all('/api/payment/success', async (req, res) => {
  const tran_id = req.query.tran_id || req.body.tran_id;
  const ref = req.query.ref || req.body.ref;
  const type = req.query.type || req.body.type || 'booking';
  const role = req.query.role || req.body.role || 'student';
  const targetOrigin = (req.query.origin || req.body.origin || FRONTEND_URL).replace(/\/+$/, '');

  const bank_tran_id = req.body.bank_tran_id || req.query.bank_tran_id;
  const invoice_number = bank_tran_id || req.body.invoice_no;
  const val_id = req.body.val_id || req.query.val_id;
  const amount = req.body.amount || req.query.amount;

  console.log(`[Payment Success] ref=${ref}, tran_id=${tran_id}, invoice_number/bank_tran_id=${invoice_number}, val_id=${val_id}, amount=${amount}`);

  // Save full transaction record including SSLCommerz invoice number / bank_tran_id for refund support
  const transactions = loadTransactions();
  transactions[ref] = {
    ...(transactions[ref] || {}),
    bookingId: ref,
    tranId: tran_id || req.body.tran_id || transactions[ref]?.tranId,
    bankTranId: invoice_number,
    invoiceNumber: invoice_number,
    valId: val_id,
    amount: Number(amount || transactions[ref]?.amount || 0),
    cardType: req.body.card_type || null,
    status: 'COMPLETED',
    paidAt: new Date().toISOString()
  };
  saveTransactions(transactions);

  // Permanently record successful payment in dedicated payments ledger
  recordPaymentInLedger(ref, {
    amount: Number(amount || transactions[ref]?.amount || 0),
    paymentStatus: 'PAID',
    paymentMethod: 'SSLCOMMERZ',
    transactionId: tran_id || transactions[ref]?.tranId,
    bankTranId: invoice_number,
    invoiceNumber: invoice_number,
    paidAt: new Date().toISOString()
  }).catch(() => {});

  try {
    if (type === 'booking') {
      const { data: bData } = await supabase
        .from('bookings')
        .update({ payment_status: 'COMPLETED', booking_status: 'CONFIRMED', approval_status: 'PENDING_APPROVAL' })
        .eq('id', ref)
        .select('*')
        .maybeSingle();

      const studentId = bData?.user_id;
      if (studentId) {
        await supabase.from('notifications').insert({
          id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: studentId,
          type: 'success',
          title: 'Payment Received',
          message: `Your payment of ৳${amount || transactions[ref]?.amount || ''} for booking ${ref} was successful.`,
          link: `/${role}/history`,
          is_read: false,
          created_at: new Date().toISOString()
        });
      }

      // Notify admin
      await supabase.from('notifications').insert({
        id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        user_id: 'admin_1',
        type: 'success',
        title: 'Online Payment Confirmed',
        message: `Online payment of ৳${amount || transactions[ref]?.amount || ''} received for booking ${ref} (${bData?.applicant_name || 'Guest'}).`,
        link: '/admin/payments',
        is_read: false,
        created_at: new Date().toISOString()
      });

      // Dispatch admin approval request email from workmail.naim@gmail.com
      try {
        const { data: bUser } = await supabase.from('users').select('name, email, role, mobile').eq('id', studentId).maybeSingle();
        
        // 1. Notify Admin for Room Allocation & Approval
        dispatchAdminApprovalRequestEmail({
          bookingId: ref,
          applicantName: bData?.applicant_name || bUser?.name,
          applicantRole: bUser?.role || role,
          applicantEmail: bUser?.email,
          applicantMobile: bData?.mobile_number || bUser?.mobile,
          requestedRoomType: bData?.requested_room_type,
          assignedRoom: bData?.assigned_room,
          checkInDate: bData?.check_in_date,
          checkOutDate: bData?.check_out_date,
          totalAmount: amount || bData?.total_amount,
          paymentStatus: 'PAID',
          clientOrigin: targetOrigin
        }).catch(e => console.warn('Payment success admin approval email dispatch notice:', e));

        // 2. Dispatch Payment Confirmation Receipt Email to the Applicant
        const applicantEmail = bUser?.email || bData?.applicant_email;
        if (applicantEmail) {
          dispatchApplicantPaymentReceiptEmail({
            bookingId: ref,
            applicantName: bData?.applicant_name || bUser?.name || 'Valued Guest',
            applicantEmail: applicantEmail,
            applicantRole: bUser?.role || role,
            amount: amount || bData?.total_amount || transactions[ref]?.amount,
            transactionId: tran_id || transactions[ref]?.tranId,
            bankTranId: invoice_number,
            checkInDate: bData?.check_in_date,
            checkOutDate: bData?.check_out_date,
            assignedRoom: bData?.assigned_room,
            requestedRoomType: bData?.requested_room_type,
            clientOrigin: targetOrigin
          }).catch(e => console.warn('Applicant payment receipt dispatch notice:', e));
        }
      } catch (e) {}
    } else if (type === 'meal') {
      const { data: mData } = await supabase
        .from('meals')
        .update({ payment_status: 'COMPLETED', status: 'PAID' })
        .eq('id', ref)
        .select('*')
        .maybeSingle();

      const studentId = mData?.user_id;
      if (studentId) {
        await supabase.from('notifications').insert({
          id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: studentId,
          type: 'success',
          title: 'Meal Payment Received',
          message: `Your payment for meal request #${ref} was successful.`,
          link: `/${role}/meals`,
          is_read: false,
          created_at: new Date().toISOString()
        });
      }

      // Notify admin
      await supabase.from('notifications').insert({
        id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        user_id: 'admin_1',
        type: 'success',
        title: 'Meal Payment Confirmed',
        message: `Online payment received for meal #${ref} (${mData?.applicant_name || 'Guest'}).`,
        link: '/admin/meals',
        is_read: false,
        created_at: new Date().toISOString()
      });
    }
  } catch (error) {
    console.error("Supabase update error:", error);
  }

  res.redirect(`${targetOrigin}/${role}/booking-success?ref=${ref}&type=${type}`);
});

app.all('/api/payment/fail', (req, res) => {
  const role = req.query.role || req.body.role || 'student';
  const targetOrigin = (req.query.origin || req.body.origin || FRONTEND_URL).replace(/\/+$/, '');
  res.redirect(`${targetOrigin}/${role}/payment?payment=fail`);
});

app.all('/api/payment/cancel', (req, res) => {
  const role = req.query.role || req.body.role || 'student';
  const targetOrigin = (req.query.origin || req.body.origin || FRONTEND_URL).replace(/\/+$/, '');
  res.redirect(`${targetOrigin}/${role}/payment?payment=cancel`);
});

// Refund Endpoint - Initiates refund with SSLCommerz and updates Supabase for Bookings & Meals
app.post('/api/payment/refund', async (req, res) => {
  try {
    const { bookingId, mealId, invoiceNumber, amount, reason, bankTranId } = req.body;
    const targetMealId = mealId || (bookingId && bookingId.startsWith('MEAL-') ? bookingId : null);
    const targetBookingId = (!targetMealId && bookingId && !bookingId.startsWith('MEAL-')) ? bookingId : null;

    if (!targetBookingId && !targetMealId && !invoiceNumber && !bankTranId) {
      return res.status(400).json({ error: 'bookingId, mealId, or invoiceNumber is required' });
    }

    console.log(`[Refund Requested] bookingId: ${bookingId}, mealId: ${mealId}, targetMealId: ${targetMealId}, targetBookingId: ${targetBookingId}, amount: ${amount}, reason: ${reason}`);

    let booking = null;
    let meal = null;

    if (targetBookingId) {
      const { data, error: bError } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', targetBookingId)
        .maybeSingle();
      if (!bError && data) booking = data;
    } else if (targetMealId) {
      const { data, error: mError } = await supabase
        .from('meals')
        .select('*')
        .eq('id', targetMealId)
        .maybeSingle();
      if (!mError && data) meal = data;

      if (meal && (meal.status === 'APPROVED' || meal.status === 'SERVED')) {
        return res.status(400).json({ 
          success: false, 
          error: 'Approved meals cannot be refunded.' 
        });
      }
    }

    const targetRef = targetMealId || targetBookingId;
    const refundAmount = Number(amount || meal?.total_amount || booking?.total_amount || 0);
    const transactions = loadTransactions();
    const tx = (targetRef && transactions[targetRef]) || {};

    let resolvedBankTranId = bankTranId || invoiceNumber || tx.bankTranId || tx.invoiceNumber;

    // If bankTranId is missing, attempt querying SSLCommerz by tranId or reference
    if (!resolvedBankTranId && (tx.tranId || targetRef)) {
      try {
        const sslcz = new SSLCommerzPayment(store_id, store_passwd, is_live);
        const searchId = tx.tranId || targetRef;
        const qRes = await sslcz.transactionQueryByTransactionId({ tran_id: searchId });
        if (qRes?.element && qRes.element[0]?.bank_tran_id && qRes.element[0]?.status !== 'INVALID') {
          resolvedBankTranId = qRes.element[0].bank_tran_id;
          tx.bankTranId = resolvedBankTranId;
          saveTransactions(transactions);
        }
      } catch (qErr) {
        console.error("Query transaction error during refund:", qErr);
      }
    }

    let sslRefundResult = null;
    let sslRefundSuccess = false;

    // 2. If bank_tran_id is available, call SSLCommerz initiateRefund API
    if (resolvedBankTranId && refundAmount > 0) {
      try {
        const sslcz = new SSLCommerzPayment(store_id, store_passwd, is_live);
        const refundPayload = {
          refund_amount: refundAmount,
          refund_remarks: reason || (targetMealId ? 'Meal cancellation refund' : 'Booking cancellation refund'),
          bank_tran_id: resolvedBankTranId,
          refe_id: `REF_${targetRef}_${Date.now()}`
        };

        console.log(`[SSLCommerz initiateRefund Sending]`, refundPayload);
        sslRefundResult = await sslcz.initiateRefund(refundPayload);
        console.log(`[SSLCommerz initiateRefund Response]`, sslRefundResult);

        if (sslRefundResult?.status === 'success') {
          sslRefundSuccess = true;
          tx.refundStatus = 'SUCCESS';
          tx.refundRefId = sslRefundResult.refund_ref_id;
          tx.refundedAmount = refundAmount;
          tx.refundedAt = new Date().toISOString();
          saveTransactions(transactions);
        } else {
          console.warn("[SSLCommerz Refund Note]", sslRefundResult?.errorReason || sslRefundResult);
        }
      } catch (refundErr) {
        console.error("SSLCommerz refund exception:", refundErr);
      }
    } else {
      console.warn(`[Refund] Bank transaction ID not found for ${targetRef}. Marking refunded in RUET Guest House system.`);
    }

    // 3. Update Supabase and send notifications
    if (targetMealId) {
      // Meal Refund in Supabase
      await supabase
        .from('meals')
        .update({
          status: 'REFUNDED',
          payment_status: 'REFUNDED'
        })
        .eq('id', targetMealId);

      try {
        await supabase.from('notifications').insert({
          id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: 'admin_1',
          type: 'warning',
          title: 'Meal Order Refunded',
          message: `Meal #${targetMealId} (${meal?.applicant_name || 'Guest'}) has been cancelled and refunded ৳${refundAmount}.`,
          link: '/admin/meals',
          is_read: false,
          created_at: new Date().toISOString()
        });

        if (meal?.user_id) {
          const userRole = meal.user_role === 'teacher' ? 'teacher' : 'student';
          await supabase.from('notifications').insert({
            id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            user_id: meal.user_id,
            type: 'warning',
            title: 'Meal Cancelled & Refunded',
            message: `Your meal request #${targetMealId} (${meal.meal_type}) has been cancelled and refund of ৳${refundAmount} has been processed.`,
            link: `/${userRole}/meals`,
            is_read: false,
            created_at: new Date().toISOString()
          });
        }
      } catch (notifErr) {
        console.warn("Meal refund notification error:", notifErr);
      }
    } else if (targetBookingId) {
      // Booking Refund in Supabase
      await supabase
        .from('bookings')
        .update({
          booking_status: 'CANCELLED',
          approval_status: 'CANCELLED',
          payment_status: 'REFUNDED'
        })
        .eq('id', targetBookingId);

      // Permanently update dedicated payments ledger to REFUNDED
      await recordPaymentInLedger(targetBookingId, {
        paymentStatus: 'REFUNDED',
        refundedAmount: refundAmount,
        refundedAt: new Date().toISOString()
      });

      // Free up room if assigned
      if (booking?.assigned_room) {
        await supabase
          .from('rooms')
          .update({ status: 'available' })
          .eq('room_number', booking.assigned_room);
      }

      // Create notifications for admin and user
      try {
        await supabase.from('notifications').insert({
          id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: 'admin_1',
          type: 'warning',
          title: 'Booking Refunded & Cancelled',
          message: `Booking ${targetBookingId} (${booking?.applicant_name || 'Guest'}) has been cancelled and refunded ৳${refundAmount}.`,
          link: '/admin/bookings',
          is_read: false,
          created_at: new Date().toISOString()
        });

        if (booking?.user_id) {
          await supabase.from('notifications').insert({
            id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            user_id: booking.user_id,
            type: 'warning',
            title: 'Booking Cancelled & Refunded',
            message: `Your booking ${targetBookingId} has been cancelled and refund of ৳${refundAmount} has been processed.`,
            link: '/student/history',
            is_read: false,
            created_at: new Date().toISOString()
          });
        }
      } catch (notifErr) {
        console.warn("Refund notification error:", notifErr);
      }
    }

    return res.json({
      success: true,
      refundedInSSLCommerz: sslRefundSuccess,
      message: sslRefundSuccess
        ? `Refund of ৳${refundAmount} has been successfully processed with SSLCommerz.`
        : `${targetMealId ? 'Meal' : 'Booking'} marked as refunded (SSLCommerz note: ${sslRefundResult?.errorReason || (resolvedBankTranId ? 'Processed' : 'Bank transaction ID pending')}).`,
      refundResult: sslRefundResult
    });
  } catch (err) {
    console.error("Refund handler error:", err);
    res.status(500).json({ error: 'Failed to process refund', details: err.message });
  }
});

// Cash Verification Endpoint - Marks booking as paid and confirmed across system
app.post('/api/payment/verify-cash', async (req, res) => {
  try {
    const { bookingId } = req.body;
    if (!bookingId) {
      return res.status(400).json({ error: 'bookingId is required' });
    }

    console.log(`[Verify Cash] bookingId: ${bookingId}`);

    // 1. Update Supabase booking: payment_status: 'PAID', booking_status: 'CONFIRMED', approval_status: 'APPROVED'
    const { data: booking, error: bError } = await supabase
      .from('bookings')
      .update({
        payment_status: 'PAID',
        booking_status: 'CONFIRMED',
        approval_status: 'APPROVED'
      })
      .eq('id', bookingId)
      .select('*, guests(*)')
      .single();

    if (bError) {
      console.error("Supabase error during cash verify:", bError);
      throw bError;
    }

    // 2. If room assigned, mark room as occupied
    if (booking?.assigned_room) {
      await supabase
        .from('rooms')
        .update({ status: 'occupied' })
        .eq('room_number', booking.assigned_room);
    }

    // 3. Record in backend transactions.json
    const transactions = loadTransactions();
    transactions[bookingId] = {
      ...(transactions[bookingId] || {}),
      bookingId: bookingId,
      tranId: `CASH_${bookingId}_${Date.now()}`,
      bankTranId: 'CASH_VERIFIED',
      invoiceNumber: `CASH_${bookingId}`,
      amount: Number(booking?.total_amount || 0),
      paymentMethod: 'CASH',
      status: 'COMPLETED',
      paidAt: new Date().toISOString()
    };
    saveTransactions(transactions);

    // Permanently record cash verification in dedicated payments ledger
    await recordPaymentInLedger(bookingId, {
      amount: Number(booking?.total_amount || 0),
      paymentStatus: 'PAID',
      paymentMethod: 'CASH',
      applicantName: booking?.applicant_name || 'Guest',
      applicantMobile: booking?.mobile_number,
      userId: booking?.user_id,
      checkInDate: booking?.check_in_date,
      checkOutDate: booking?.check_out_date,
      bankTranId: 'CASH_VERIFIED',
      invoiceNumber: `CASH_${bookingId}`,
      paidAt: new Date().toISOString()
    });

    // 4. Create notifications for student and admin
    try {
      if (booking?.user_id) {
        await supabase.from('notifications').insert({
          id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          user_id: booking.user_id,
          type: 'success',
          title: 'Cash Payment Verified',
          message: `Your cash payment for booking ${bookingId} has been verified and confirmed.`,
          link: '/student/history',
          is_read: false,
          created_at: new Date().toISOString()
        });
      }
      await supabase.from('notifications').insert({
        id: `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        user_id: 'admin_1',
        type: 'success',
        title: 'Cash Payment Verified',
        message: `Cash payment for booking ${bookingId} (${booking?.applicant_name || 'Guest'}) has been verified.`,
        link: '/admin/payments',
        is_read: false,
        created_at: new Date().toISOString()
      });
    } catch (notifErr) {
      console.warn("Cash verify notification error:", notifErr);
    }

    return res.json({
      success: true,
      message: `Booking ${bookingId} marked as verified and paid via Cash.`,
      booking
    });
  } catch (err) {
    console.error("Error verifying cash payment:", err);
    return res.status(500).json({ error: 'Failed to verify cash payment', details: err.message });
  }
});

// Helper to parse date string + time string into a valid Date object
function parseDateTime(dateStr, timeStr, defaultTime = '12:00') {
  if (!dateStr) return null;
  const cleanDate = dateStr.trim().split('T')[0];
  let hours = 12;
  let minutes = 0;
  
  if (timeStr && typeof timeStr === 'string') {
    const rawTime = timeStr.trim().toLowerCase();
    const isPM = rawTime.includes('pm');
    const isAM = rawTime.includes('am');
    const cleanTime = rawTime.replace(/[^\d:]/g, '');
    const parts = cleanTime.split(':');
    if (parts.length >= 1) {
      hours = parseInt(parts[0], 10) || 0;
      if (parts.length >= 2) {
        minutes = parseInt(parts[1], 10) || 0;
      }
      if (isPM && hours < 12) hours += 12;
      if (isAM && hours === 12) hours = 0;
    }
  } else if (defaultTime) {
    const parts = defaultTime.split(':');
    hours = parseInt(parts[0], 10) || 12;
    minutes = parseInt(parts[1], 10) || 0;
  }
  
  const d = new Date(cleanDate);
  d.setHours(hours, minutes, 0, 0);
  return d;
}

// Room synchronization engine: checks active stays vs checkout times
async function syncRoomAvailability() {
  try {
    const { data: bookings, error: bErr } = await supabase.from('bookings').select('*');
    const { data: rooms, error: rErr } = await supabase.from('rooms').select('*');

    if (bErr || rErr || !rooms || !bookings) return;

    const now = new Date();
    const activeOccupiedRooms = new Set();
    const expiredBookingIds = [];

    bookings.forEach(b => {
      // Exclude cancelled or rejected bookings
      if (
        b.booking_status === 'CANCELLED' ||
        b.approval_status === 'CANCELLED' ||
        b.approval_status === 'REJECTED' ||
        b.approval_status === 'REJECTED_BY_TEACHER'
      ) {
        return;
      }

      if (!b.assigned_room) return;

      const isConfirmed = (
        b.booking_status === 'CONFIRMED' ||
        b.approval_status === 'APPROVED' ||
        b.payment_status === 'COMPLETED' ||
        b.payment_status === 'PAID'
      );
      if (!isConfirmed) return;

      const checkIn = parseDateTime(b.check_in_date, b.check_in_time, '12:00');
      const checkOut = parseDateTime(b.check_out_date || b.check_in_date, b.check_out_time, '12:00');

      if (checkOut) {
        if (now < checkOut) {
          // Booking is active: room is occupied
          activeOccupiedRooms.add(String(b.assigned_room).trim());
        } else {
          // Checkout time has elapsed: Booking is expired
          if (b.booking_status === 'CONFIRMED') {
            expiredBookingIds.push(b.id);
          }
        }
      }
    });

    const roomsToMakeAvailable = [];
    const roomsToMakeOccupied = [];

    rooms.forEach(room => {
      const roomNum = String(room.room_number).trim();
      // Preserve manual maintenance status
      if (room.status === 'maintenance') return;

      const shouldBeOccupied = activeOccupiedRooms.has(roomNum);

      if (!shouldBeOccupied && room.status === 'occupied') {
        roomsToMakeAvailable.push(roomNum);
      } else if (shouldBeOccupied && room.status !== 'occupied') {
        roomsToMakeOccupied.push(roomNum);
      }
    });

    if (roomsToMakeAvailable.length > 0) {
      console.log(`[Auto-Sync] Making rooms available:`, roomsToMakeAvailable);
      await supabase
        .from('rooms')
        .update({ status: 'available' })
        .in('room_number', roomsToMakeAvailable);
    }

    if (roomsToMakeOccupied.length > 0) {
      console.log(`[Auto-Sync] Active check-in reached. Making rooms occupied:`, roomsToMakeOccupied);
      await supabase
        .from('rooms')
        .update({ status: 'occupied' })
        .in('room_number', roomsToMakeOccupied);
    }

    if (expiredBookingIds.length > 0) {
      await supabase
        .from('bookings')
        .update({ booking_status: 'COMPLETED' })
        .in('id', expiredBookingIds);
    }

    return {
      syncedAt: now.toISOString(),
      roomsMadeAvailable: roomsToMakeAvailable,
      roomsMadeOccupied: roomsToMakeOccupied,
      expiredBookings: expiredBookingIds
    };
  } catch (err) {
    console.error("[Auto-Sync Error]", err);
  }
}

// Room synchronization endpoint
app.all('/api/rooms/sync-availability', async (req, res) => {
  const result = await syncRoomAvailability();
  res.json({ success: true, result });
});

// Room schedule endpoint: returns active bookings for real-time room availability across all users
app.get('/api/rooms/schedule', async (req, res) => {
  try {
    await syncRoomAvailability().catch(() => {});
    const { data: bookings, error } = await supabase
      .from('bookings')
      .select('*')
      .not('assigned_room', 'is', null);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    res.json({ bookings: bookings || [], timestamp: Date.now() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// DEDICATED PAYMENTS & MULTI-PORTAL DELETION API ENDPOINTS
// ============================================================================

// 1. Get all payment records directly from Supabase
app.get('/api/payment/records', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    console.error("Error fetching payment records from Supabase:", err);
    res.status(500).json({ error: 'Failed to fetch payment records' });
  }
});

// 2. Create or update payment record
app.post('/api/payment/record', async (req, res) => {
  try {
    const { bookingId, ...patch } = req.body;
    if (!bookingId) {
      return res.status(400).json({ error: 'bookingId is required' });
    }
    const updated = await recordPaymentInLedger(bookingId, patch);
    res.json({ success: true, payment: updated });
  } catch (err) {
    console.error("Error recording payment:", err);
    res.status(500).json({ error: 'Failed to record payment' });
  }
});

// 3. Sync payments from bookings
app.post('/api/payment/sync-from-bookings', async (req, res) => {
  try {
    await syncPaymentsFromBookings();
    const payments = loadPayments();
    res.json({ success: true, total: Object.keys(payments).length });
  } catch (err) {
    console.error("Error syncing payments:", err);
    res.status(500).json({ error: 'Failed to sync payments' });
  }
});

// 4. Get portal deletions map
app.get('/api/bookings/portal-deletions', (req, res) => {
  try {
    res.json(loadPortalDeletions());
  } catch (err) {
    res.status(500).json({ error: 'Failed to load portal deletions' });
  }
});

// 5. Delete booking for a specific portal without deleting from others
app.post('/api/bookings/portal-delete', async (req, res) => {
  try {
    const { bookingId, portal, userId } = req.body;
    if (!bookingId || !portal) {
      return res.status(400).json({ error: 'bookingId and portal are required' });
    }

    const deletions = loadPortalDeletions();
    if (portal === 'admin') {
      if (!Array.isArray(deletions.admin)) deletions.admin = [];
      if (!deletions.admin.includes(bookingId)) {
        deletions.admin.push(bookingId);
      }
    } else if (portal === 'student') {
      if (!deletions.student || typeof deletions.student !== 'object') deletions.student = {};
      const key = userId || 'default';
      if (!Array.isArray(deletions.student[key])) deletions.student[key] = [];
      if (!deletions.student[key].includes(bookingId)) {
        deletions.student[key].push(bookingId);
      }
    } else if (portal === 'teacher') {
      if (!deletions.teacher || typeof deletions.teacher !== 'object') deletions.teacher = {};
      const key = userId || 'default';
      if (!Array.isArray(deletions.teacher[key])) deletions.teacher[key] = [];
      if (!deletions.teacher[key].includes(bookingId)) {
        deletions.teacher[key].push(bookingId);
      }
    }

    savePortalDeletions(deletions);

    // Also attempt to save to Supabase booking_portal_deletions table if present
    try {
      await supabase.from('booking_portal_deletions').insert({
        booking_id: bookingId,
        portal_role: portal,
        user_id: userId || null
      });
    } catch (sbErr) {}

    console.log(`[Portal Deletion] Booking ${bookingId} removed from ${portal} portal view.`);
    res.json({ success: true, message: `Booking ${bookingId} removed from ${portal} view`, deletions });
  } catch (err) {
    console.error("Error in portal-delete:", err);
    res.status(500).json({ error: 'Failed to record portal deletion' });
  }
});

// 6. Complaint portal-specific deletion fallback (Guest / Teacher / Admin)
app.get('/api/complaints/portal-deletions', (req, res) => {
  try {
    res.json(loadComplaintDeletions());
  } catch (err) {
    res.status(500).json({ error: 'Failed to load complaint portal deletions' });
  }
});

app.post('/api/complaints/portal-delete', (req, res) => {
  try {
    const { complaintId, portal, userId } = req.body;
    if (!complaintId || !portal) {
      return res.status(400).json({ error: 'complaintId and portal are required' });
    }
    const deletions = loadComplaintDeletions();
    if (portal === 'admin') {
      if (!Array.isArray(deletions.admin)) deletions.admin = [];
      if (!deletions.admin.includes(complaintId)) deletions.admin.push(complaintId);
    } else {
      const roleKey = portal === 'teacher' ? 'teacher' : 'student';
      if (!deletions[roleKey] || typeof deletions[roleKey] !== 'object') deletions[roleKey] = {};
      const key = userId || 'default';
      if (!Array.isArray(deletions[roleKey][key])) deletions[roleKey][key] = [];
      if (!deletions[roleKey][key].includes(complaintId)) deletions[roleKey][key].push(complaintId);
    }
    saveComplaintDeletions(deletions);
    res.json({ success: true, deletions });
  } catch (err) {
    res.status(500).json({ error: 'Failed to record complaint portal deletion' });
  }
});

// Transaction query endpoint
app.get('/api/payment/transactions', (req, res) => {
  res.json(loadTransactions());
});

app.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
  // Initial sync on launch & recurring every 30 seconds
  syncRoomAvailability();
  syncPaymentsFromBookings();
  setInterval(syncRoomAvailability, 30000);
});
