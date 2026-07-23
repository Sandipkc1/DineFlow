const express = require('express');
const router = express.Router();
const QRCode = require('qrcode');
const db = require('../config/db');
const os = require('os');
const { verifyToken, ownedBy } = require('../middleware/auth');

function getLocalIP() {
    for (const ifaces of Object.values(os.networkInterfaces())) {
        for (const iface of ifaces) {
            if (iface.family === 'IPv4' && !iface.internal) return iface.address;
        }
    }
    return 'localhost';
}

router.get('/generate/:tableId', verifyToken, async (req, res) => {
    try {
        const [[table]] = await db.query('SELECT * FROM `tables` WHERE id = ?', [req.params.tableId]);
        if (!table) return res.status(404).json({ error: 'Table not found' });

        const ip = getLocalIP();
        const port = process.env.PORT || 3000;
        const orderUrl = `http://${ip}:${port}/order?table=${req.params.tableId}&restaurant=${table.restaurant_id}`;
        const qrDataUrl = await QRCode.toDataURL(orderUrl, { width: 300, margin: 2 });

        await db.query('UPDATE `tables` SET qr_code_url = ? WHERE id = ?', [orderUrl, req.params.tableId]);
        res.json({ table_number: table.table_number, qr_code: qrDataUrl, order_url: orderUrl });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/tables/:restaurantId', async (req, res) => {
    try {
        const [results] = await db.query('SELECT * FROM `tables` WHERE restaurant_id = ?', [req.params.restaurantId]);
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/tables', verifyToken, async (req, res) => {
    const { restaurant_id, table_number } = req.body;
    if (!restaurant_id || !table_number)
        return res.status(400).json({ error: 'restaurant_id and table_number are required' });
    if (!ownedBy(req, restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [result] = await db.query(
            'INSERT INTO `tables` (restaurant_id, table_number) VALUES (?, ?)',
            [restaurant_id, table_number]
        );
        res.json({ message: 'Table added!', id: result.insertId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/tables/:id', verifyToken, async (req, res) => {
    try {
        const [[table]] = await db.query('SELECT restaurant_id FROM `tables` WHERE id = ?', [req.params.id]);
        if (!table) return res.status(404).json({ error: 'Table not found' });
        if (!ownedBy(req, table.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('DELETE FROM `tables` WHERE id = ?', [req.params.id]);
        res.json({ message: 'Table deleted!' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
