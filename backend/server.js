const dns = require('dns');
const express=require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const connectDb = require('./config/db');
const authRoutes=require('./routes/auth.routes');
const productRoutes=require('./routes/product.routes.js')
const cloudeRoute=require('./routes/upload')
const orderAndCartRoutes=require('./routes/orderAndCart.routes');
const adminRoutes=require('./routes/admin.routes');

require('dotenv').config();
// Loads Razorpay config; throws at startup if the Razorpay env vars are missing
require('./config/razorpay');
const paymentRoutes=require('./routes/payment.routes');
const { handleWebhook } = require('./controllers/payment.controller');
const { startPaymentExpiryJob } = require('./utils/paymentExpiryJob');
const app=express();
const PORT=process.env.PORT

app.set('trust proxy', 1);

// Set custom DNS servers to resolve MongoDB SRV records
dns.setServers(['1.1.1.1', '8.8.8.8']);
//  'https://morisikaproject-4.onrender.com',

const allowedOrigins = [
 'http://localhost:5173',
  process.env.FRONTEND_URL,
  ...(process.env.FRONTEND_URLS ? process.env.FRONTEND_URLS.split(',').map((url) => url.trim()) : []),
].filter(Boolean);

// CORS Configuration
app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser tools like Postman/curl (no Origin header)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('CORS not allowed for this origin'));
  },
  credentials: true,
}));

// Razorpay webhook needs the raw body for signature verification, so it must be
// mounted BEFORE express.json()
app.post('/api/payment/webhook', express.raw({ type: '*/*', limit: '1mb' }), handleWebhook);

app.use(express.json());
app.use(cookieParser());

// Lightweight endpoint for uptime checks/keep-alive pings
app.get('/api/health', (req, res) => {
  res.status(200).json({ ok: true, timestamp: new Date().toISOString() });
});


app.use('/api/auth',authRoutes);
app.use('/api/upload',cloudeRoute);

//Product Routes
app.use('/api/product',productRoutes);

//order and cart routes
app.use('/api/cart',orderAndCartRoutes);

//payment routes (Razorpay)
app.use('/api/payment',paymentRoutes);

//admin routes (admin role required)
app.use('/api/admin',adminRoutes);

require('./config/cleanUp');

app.listen(PORT,()=>{
    connectDb();
    startPaymentExpiryJob();
    console.log('Server is running on port '+PORT);
})

