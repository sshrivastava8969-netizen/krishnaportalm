'use strict';
// Run on your own computer / VPS:  npm start   (needs Node 22.13+ for the built-in SQLite)
const os = require('os');
const app = require('./lib/app');
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log('\n  Krishna Enterprise Portal is running\n');
  console.log(`  Open on this computer :  http://localhost:${PORT}`);
  const nets = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal);
  nets.forEach(n => console.log(`  Open on phone (same WiFi): http://${n.address}:${PORT}`));
  console.log('\n  Login:  Krishna  /  Krishna@123\n');
});
