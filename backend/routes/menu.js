const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken, ownedBy } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// ── Upload config ─────────────────────────────────────────────────────────────

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const ALLOWED_EXTS  = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, '../../uploads');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, Date.now() + '-' + Math.round(Math.random() * 1e9) + ext);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (ALLOWED_MIMES.has(file.mimetype) && ALLOWED_EXTS.has(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only image files (jpg, png, gif, webp) are allowed'));
        }
    }
});

// ── Helper ────────────────────────────────────────────────────────────────────

function safeParseModifiers(raw) {
    if (!raw) return [];
    try { return JSON.parse(raw); } catch { return []; }
}

// ── Categories (admin) ────────────────────────────────────────────────────────
// MUST be defined BEFORE the /:restaurantId wildcard below.

router.get('/categories/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId))
        return res.status(403).json({ error: 'Forbidden' });
    try {
        const [rows] = await db.query(
            'SELECT * FROM categories WHERE restaurant_id = ? ORDER BY display_order',
            [req.params.restaurantId]
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch categories' });
    }
});

router.post('/category', verifyToken, async (req, res) => {
    const { restaurant_id, name } = req.body;
    if (!restaurant_id || !name) return res.status(400).json({ error: 'restaurant_id and name required' });
    if (!ownedBy(req, restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [[{ maxOrder }]] = await db.query(
            'SELECT COALESCE(MAX(display_order),0) AS maxOrder FROM categories WHERE restaurant_id = ?',
            [restaurant_id]
        );
        const [result] = await db.query(
            'INSERT INTO categories (restaurant_id, name, display_order) VALUES (?, ?, ?)',
            [restaurant_id, name, maxOrder + 1]
        );
        res.json({ message: 'Category added!', id: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to add category' });
    }
});

router.put('/category/:id', verifyToken, async (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'name required' });
    try {
        const [[cat]] = await db.query('SELECT restaurant_id FROM categories WHERE id = ?', [req.params.id]);
        if (!cat) return res.status(404).json({ error: 'Category not found' });
        if (!ownedBy(req, cat.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE categories SET name = ? WHERE id = ?', [name, req.params.id]);
        res.json({ message: 'Category renamed!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to rename category' });
    }
});

router.delete('/category/:id', verifyToken, async (req, res) => {
    try {
        const [[cat]] = await db.query('SELECT restaurant_id FROM categories WHERE id = ?', [req.params.id]);
        if (!cat) return res.status(404).json({ error: 'Category not found' });
        if (!ownedBy(req, cat.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE menu_items SET category_id = NULL WHERE category_id = ?', [req.params.id]);
        await db.query('DELETE FROM categories WHERE id = ?', [req.params.id]);
        res.json({ message: 'Category deleted!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete category' });
    }
});

// ── Menu items (admin) ────────────────────────────────────────────────────────

router.post('/item', verifyToken, async (req, res) => {
    const { restaurant_id, category_id, name, description, price, image_url } = req.body;
    if (!restaurant_id || !name || price === undefined)
        return res.status(400).json({ error: 'restaurant_id, name, and price are required' });
    if (!ownedBy(req, restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
    const parsedPrice = parseFloat(price);
    if (isNaN(parsedPrice) || parsedPrice < 0)
        return res.status(400).json({ error: 'Invalid price' });
    try {
        const [result] = await db.query(
            'INSERT INTO menu_items (restaurant_id, category_id, name, description, price, image_url) VALUES (?, ?, ?, ?, ?, ?)',
            [restaurant_id, category_id || null, name, description || '', parsedPrice, image_url || '']
        );
        res.json({ message: 'Menu item added!', id: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to add menu item' });
    }
});

router.put('/item/:id/availability', verifyToken, async (req, res) => {
    const val = Number(req.body.is_available);
    if (![0, 1].includes(val)) return res.status(400).json({ error: 'is_available must be 0 or 1' });
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE menu_items SET is_available = ? WHERE id = ?', [val, req.params.id]);
        res.json({ message: 'Updated!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update availability' });
    }
});

router.put('/item/:id/photo', verifyToken, upload.single('photo'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        const imageUrl = '/uploads/' + req.file.filename;
        await db.query('UPDATE menu_items SET image_url = ? WHERE id = ?', [imageUrl, req.params.id]);
        res.json({ message: 'Photo updated!', image_url: imageUrl });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update photo' });
    }
});

router.put('/item/:id/stock', verifyToken, async (req, res) => {
    const { stock_quantity } = req.body;
    const qty = (stock_quantity === null || stock_quantity === '') ? null : parseInt(stock_quantity);
    if (qty !== null && isNaN(qty)) return res.status(400).json({ error: 'Invalid stock_quantity' });
    let status = 'in_stock';
    let available = 1;
    if (qty !== null) {
        if (qty <= 0)      { status = 'out_of_stock'; available = 0; }
        else if (qty <= 5) { status = 'low_stock'; }
    }
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query(
            'UPDATE menu_items SET stock_quantity = ?, stock_status = ?, is_available = ? WHERE id = ?',
            [qty, status, available, req.params.id]
        );
        res.json({ message: 'Stock updated!', stock_status: status });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update stock' });
    }
});

router.put('/item/:id/soldout', verifyToken, async (req, res) => {
    const { sold_out } = req.body;
    const status    = sold_out ? 'out_of_stock' : 'in_stock';
    const available = sold_out ? 0 : 1;
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query(
            'UPDATE menu_items SET stock_status = ?, is_available = ? WHERE id = ?',
            [status, available, req.params.id]
        );
        res.json({ message: `Item marked as ${status}` });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update item' });
    }
});

router.put('/item/:id/modifiers', verifyToken, async (req, res) => {
    const { modifiers } = req.body;
    if (!Array.isArray(modifiers)) return res.status(400).json({ error: 'modifiers must be an array' });
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE menu_items SET modifiers = ? WHERE id = ?',
            [JSON.stringify(modifiers), req.params.id]);
        res.json({ message: 'Modifiers updated!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update modifiers' });
    }
});

router.delete('/item/:id', verifyToken, async (req, res) => {
    try {
        const [[item]] = await db.query('SELECT restaurant_id FROM menu_items WHERE id = ?', [req.params.id]);
        if (!item) return res.status(404).json({ error: 'Item not found' });
        if (!ownedBy(req, item.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('DELETE FROM menu_items WHERE id = ?', [req.params.id]);
        res.json({ message: 'Deleted!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete item' });
    }
});

// ── Public menu ───────────────────────────────────────────────────────────────
// Keep this AFTER all specific routes — it is a wildcard that matches anything.

router.get('/:restaurantId', async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT c.id AS category_id, c.name AS category_name,
                   mi.id, mi.name, mi.description, mi.price, mi.image_url,
                   mi.stock_status, mi.modifiers
            FROM categories c
            LEFT JOIN menu_items mi ON mi.category_id = c.id AND mi.is_available = 1
            WHERE c.restaurant_id = ?
            ORDER BY c.display_order, mi.name
        `, [req.params.restaurantId]);

        const map = {};
        rows.forEach(row => {
            if (!map[row.category_id])
                map[row.category_id] = { id: row.category_id, name: row.category_name, items: [] };
            if (row.id) {
                map[row.category_id].items.push({
                    id: row.id, name: row.name, description: row.description,
                    price: row.price, image_url: row.image_url,
                    stock_status: row.stock_status || 'in_stock',
                    modifiers: safeParseModifiers(row.modifiers)
                });
            }
        });
        res.json(Object.values(map));
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch menu' });
    }
});

module.exports = router;
