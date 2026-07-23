const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken } = require('../middleware/auth');
const Groq = require('groq-sdk');

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// Helper to safely convert to number
function toNum(val) {
    var n = parseFloat(val);
    return isNaN(n) ? 0 : n;
}

router.post('/sales-chat', verifyToken, async (req, res) => {
    const { message } = req.body;
    const restaurantId = req.user.restaurant_id;

    try {
        // TODAY
        const todayRows = await db.query(`
            SELECT
                COUNT(*) as total_orders,
                COALESCE(SUM(total_amount), 0) as revenue,
                COALESCE(AVG(total_amount), 0) as avg_order
            FROM orders
            WHERE restaurant_id = ?
            AND DATE(created_at) = CURDATE()
            AND status != 'cancelled'
        `, [restaurantId]);
        const today = Array.isArray(todayRows[0]) ? todayRows[0][0] : todayRows[0];

        // THIS WEEK
        const weekRows = await db.query(`
            SELECT
                COUNT(*) as total_orders,
                COALESCE(SUM(total_amount), 0) as revenue
            FROM orders
            WHERE restaurant_id = ?
            AND created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            AND status != 'cancelled'
        `, [restaurantId]);
        const week = Array.isArray(weekRows[0]) ? weekRows[0][0] : weekRows[0];

        // THIS MONTH
        const monthRows = await db.query(`
            SELECT
                COUNT(*) as total_orders,
                COALESCE(SUM(total_amount), 0) as revenue
            FROM orders
            WHERE restaurant_id = ?
            AND MONTH(created_at) = MONTH(CURDATE())
            AND YEAR(created_at) = YEAR(CURDATE())
            AND status != 'cancelled'
        `, [restaurantId]);
        const month = Array.isArray(monthRows[0]) ? monthRows[0][0] : monthRows[0];

        // BEST ITEMS
        const bestRows = await db.query(`
            SELECT
                mi.name,
                SUM(oi.quantity) as total_sold,
                SUM(oi.quantity * oi.unit_price) as total_revenue
            FROM order_items oi
            JOIN menu_items mi ON mi.id = oi.menu_item_id
            JOIN orders o ON o.id = oi.order_id
            WHERE mi.restaurant_id = ?
            AND o.status != 'cancelled'
            GROUP BY mi.id, mi.name
            ORDER BY total_sold DESC
            LIMIT 10
        `, [restaurantId]);
        const bestItems = Array.isArray(bestRows[0]) ? bestRows[0] : bestRows;

        // WORST ITEMS
        const worstRows = await db.query(`
            SELECT
                mi.name,
                COALESCE(SUM(oi.quantity), 0) as total_sold,
                mi.price
            FROM menu_items mi
            LEFT JOIN order_items oi ON oi.menu_item_id = mi.id
            LEFT JOIN orders o ON o.id = oi.order_id
                AND o.status != 'cancelled'
            WHERE mi.restaurant_id = ?
            GROUP BY mi.id, mi.name, mi.price
            ORDER BY total_sold ASC
            LIMIT 5
        `, [restaurantId]);
        const worstItems = Array.isArray(worstRows[0]) ? worstRows[0] : worstRows;

        // PAYMENT BREAKDOWN
        const payRows = await db.query(`
            SELECT
                COALESCE(payment_method, 'unknown') as payment_method,
                COUNT(*) as count,
                COALESCE(SUM(total_amount), 0) as revenue
            FROM orders
            WHERE restaurant_id = ?
            AND status != 'cancelled'
            GROUP BY payment_method
        `, [restaurantId]);
        const payments = Array.isArray(payRows[0]) ? payRows[0] : payRows;

        // DAILY REVENUE (last 7 days)
        const dailyRows = await db.query(`
            SELECT
                DATE(created_at) as date,
                COUNT(*) as orders,
                COALESCE(SUM(total_amount), 0) as revenue
            FROM orders
            WHERE restaurant_id = ?
            AND created_at >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            AND status != 'cancelled'
            GROUP BY DATE(created_at)
            ORDER BY date ASC
        `, [restaurantId]);
        const daily = Array.isArray(dailyRows[0]) ? dailyRows[0] : dailyRows;

        // PEAK HOURS
        const peakRows = await db.query(`
            SELECT
                HOUR(created_at) as hour,
                COUNT(*) as order_count
            FROM orders
            WHERE restaurant_id = ?
            AND status != 'cancelled'
            AND created_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
            GROUP BY HOUR(created_at)
            ORDER BY order_count DESC
            LIMIT 5
        `, [restaurantId]);
        const peaks = Array.isArray(peakRows[0]) ? peakRows[0] : peakRows;

        // ── LOG DATA FOR DEBUGGING ──
        console.log('AI Sales Data:', {
            today, week, month,
            bestItems: bestItems.length,
            worstItems: worstItems.length,
            payments: payments.length,
            daily: daily.length,
            peaks: peaks.length
        });

        // ── BUILD CONTEXT ──
        const systemPrompt = `You are an expert AI sales analyst for a restaurant in Nepal.
You have access to the following REAL sales data. Use these exact numbers in your answer.

TODAY'S PERFORMANCE:
- Total Orders: ${today.total_orders || 0}
- Revenue: Rs. ${toNum(today.revenue).toFixed(2)}
- Average Order Value: Rs. ${toNum(today.avg_order).toFixed(2)}

THIS WEEK (last 7 days):
- Total Orders: ${week.total_orders || 0}
- Revenue: Rs. ${toNum(week.revenue).toFixed(2)}

THIS MONTH:
- Total Orders: ${month.total_orders || 0}
- Revenue: Rs. ${toNum(month.revenue).toFixed(2)}

TOP SELLING ITEMS:
${bestItems.length > 0
    ? bestItems.map((item, i) =>
        `${i+1}. ${item.name} — Sold: ${toNum(item.total_sold)} — Revenue: Rs. ${toNum(item.total_revenue).toFixed(2)}`
      ).join('\n')
    : 'No sales recorded yet'}

LEAST SELLING ITEMS:
${worstItems.length > 0
    ? worstItems.map((item, i) =>
        `${i+1}. ${item.name} — Sold: ${toNum(item.total_sold)} — Price: Rs. ${toNum(item.price)}`
      ).join('\n')
    : 'No data yet'}

PAYMENT METHODS:
${payments.length > 0
    ? payments.map(p =>
        `- ${String(p.payment_method).toUpperCase()}: ${p.count} orders — Rs. ${toNum(p.revenue).toFixed(2)}`
      ).join('\n')
    : 'No payment data yet'}

LAST 7 DAYS DAILY BREAKDOWN:
${daily.length > 0
    ? daily.map(d =>
        `- ${d.date}: ${d.orders} orders — Rs. ${toNum(d.revenue).toFixed(2)}`
      ).join('\n')
    : 'No data for last 7 days'}

PEAK HOURS (last 30 days):
${peaks.length > 0
    ? peaks.map(h =>
        `- ${h.hour}:00 to ${h.hour+1}:00 — ${h.order_count} orders`
      ).join('\n')
    : 'No peak hour data yet'}

IMPORTANT RULES:
- Use the EXACT numbers shown above in your answer
- Currency is Nepali Rupees (Rs.)
- Be friendly and give specific actionable advice
- If numbers are 0 or missing, say data is not available yet
- Keep answers clear, concise and helpful
- Use bullet points for lists`;

        // ── CALL GROQ ──
        const completion = await groq.chat.completions.create({
            model: 'llama-3.3-70b-versatile',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: message }
            ],
            temperature: 0.7,
            max_tokens: 1024,
        });

        res.json({ reply: completion.choices[0].message.content });

    } catch (error) {
        console.error('Groq AI error:', error);
        res.status(500).json({ error: 'AI error: ' + error.message });
    }
});

module.exports = router;