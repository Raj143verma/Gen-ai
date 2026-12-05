const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { devLogger } = require("./middlewares/loggermiddleware");
const app = express();

// Trust proxy when running behind Render / Nginx / Vercel / AWS ALB
app.set("trust proxy", 1);

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

const clientUrls = (process.env.CLIENT_URL || "")
    .split(",")
    .map(u => u.trim())
    .filter(Boolean);

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps, curl, Postman)
        if (!origin) return callback(null, true);

        // Allow explicitly defined client URLs
        if (clientUrls.includes(origin)) return callback(null, true);

        // Allow any local dev origin (localhost or 127.0.0.1 on any port: 5173, 5174, etc.)
        if (/^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(origin)) {
            return callback(null, true);
        }

        // Allow any Vercel deployment (preview or production)
        if (/^https:\/\/.*\.vercel\.app$/.test(origin)) {
            return callback(null, true);
        }

        return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    optionsSuccessStatus: 200
}));

// Rate limiters to protect auth and Gemini AI endpoints
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many authentication attempts. Please try again in 15 minutes." }
});

const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 80,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Rate limit exceeded for AI operations. Please wait a few minutes and try again." }
});

app.use(devLogger);

// Health check endpoint for uptime monitoring & load balancers
app.get("/api/health", (req, res) => {
    res.status(200).json({
        status: "ok",
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString()
    });
});

/* using all the routes here */
const authRouter = require("./routes/auth.routes");
const interviewRouter = require("./routes/interview.routes");

/* using all the routes here */
app.use("/api/auth", authLimiter, authRouter);
app.use("/api/interview", aiLimiter, interviewRouter);

// Global error handler (handles Multer size errors, CORS errors, and unexpected exceptions)
app.use((err, req, res, next) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "Uploaded file exceeds the 5MB size limit." });
    }
    if (err?.message && err.message.startsWith("CORS blocked")) {
        return res.status(403).json({ message: err.message });
    }
    console.error("Unhandled Express error:", err);
    return res.status(err?.status || 500).json({
        message: process.env.NODE_ENV === "production"
            ? "Internal server error"
            : (err?.message || "Internal server error")
    });
});

module.exports = app;