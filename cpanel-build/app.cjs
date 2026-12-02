// cPanel "Setup Node.js App" startup file (CloudLinux Passenger / LiteSpeed).
// Set Application Startup File to: app.cjs
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
import('./server.js').catch((err) => {
  console.error('Failed to start Tradebd server:', err);
  process.exit(1);
});
