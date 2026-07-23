const express = require('express');
const router = express.Router();
const db = require('../config/db');

const KHALTI_BASE = 'https://dev.khalti.com/api/v2';
const APP_URL = process.env.APP_URL || 'http://localhost:3000';

function khaltiSecret() {
    return process.env.KHALTI_SECRET_KEY;
}

async function khaltiPost(endpoint, body) {
    const secret = khaltiSecret();
    const res = await fetch(`${KHALTI_BASE}${endpoint}`, {
        method: 'POST',
        headers: {
            'Authorization': `key ${secret}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
    });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
}

// POST /api/payments/epayment/initiate
// Called by frontend after order is created — returns Khalti payment_url
router.post('/epayment/initiate', async (req, res) => {
    const { order_id, amount, order_name, customer_name, customer_email, customer_phone, table_id, restaurant_id } = req.body;

    if (!order_id || !amount) {
        return res.status(400).json({ error: 'order_id and amount are required' });
    }
    if (!khaltiSecret()) {
        return res.status(500).json({ error: 'Khalti is not configured on this server (KHALTI_SECRET_KEY missing)' });
    }

    const amountPaisa = Math.round(parseFloat(amount) * 100);
    const returnUrl = `${APP_URL}/api/payments/epayment/verify?order_id=${order_id}&table=${table_id || 1}&restaurant=${restaurant_id || 1}`;

    const payload = {
        return_url: returnUrl,
        website_url: APP_URL,
        amount: amountPaisa,
        purchase_order_id: `order_${order_id}`,
        purchase_order_name: order_name || `Order #${order_id}`,
        customer_info: {
            name: customer_name || 'Customer',
            email: customer_email || 'customer@example.com',
            phone: customer_phone || '9800000000'
        }
    };

    try {
        const { ok, data } = await khaltiPost('/epayment/initiate/', payload);

        if (!ok) {
            return res.status(400).json({ error: 'Khalti initiation failed', detail: data });
        }

        // Store pidx on the order for later verification (best-effort)
        try {
            await db.query('UPDATE orders SET payment_pidx = ? WHERE id = ?', [data.pidx, order_id]);
        } catch (_) {}

        res.json({ payment_url: data.payment_url, pidx: data.pidx });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/payments/epayment/verify
// Khalti redirects here after the customer completes/cancels payment.
// We verify via the lookup API, update the order, then redirect the browser back to the order page.
router.get('/epayment/verify', async (req, res) => {
    const { pidx, order_id, table, restaurant, status } = req.query;

    const trackingBase = (id, extra = '') =>
        `/order-tracking?order_id=${id}&table=${table || 1}&restaurant=${restaurant || 1}${extra}`;

    if ((status || '').toLowerCase() === 'user canceled') {
        try {
            await db.query("UPDATE orders SET payment_status = 'cancelled' WHERE id = ?", [order_id]);
        } catch (_) {}
        return res.redirect(trackingBase(order_id, '&payment=cancelled'));
    }

    if (!pidx || !khaltiSecret()) {
        return res.redirect(trackingBase(order_id, '&payment=failed'));
    }

    try {
        const { ok, data } = await khaltiPost('/epayment/lookup/', { pidx });

        if (ok && data.status === 'Completed') {
            try {
                await db.query(
                    "UPDATE orders SET payment_status = 'paid', payment_txn_id = ? WHERE id = ?",
                    [data.transaction_id || pidx, order_id]
                );
            } catch (_) {}
            return res.redirect(trackingBase(order_id));
        }

        return res.redirect(trackingBase(order_id, '&payment=failed'));
    } catch (_) {
        return res.redirect(trackingBase(order_id, '&payment=failed'));
    }
});

module.exports = router;
