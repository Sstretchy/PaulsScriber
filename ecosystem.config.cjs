const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'telegram-whisper-local-bot',
      script: path.join(__dirname, 'dist', 'index.js'),
      cwd: __dirname,
      interpreter: 'node',
      exec_mode: 'fork',
      watch: false,
      autorestart: true,
      min_uptime: '10s',
      restart_delay: 5000,
      max_restarts: 20,
      kill_timeout: 10000,
      time: true,
      out_file: path.join(__dirname, 'logs', 'pm2-out.log'),
      error_file: path.join(__dirname, 'logs', 'pm2-error.log'),
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'cock-size-bot',
      script: path.join(__dirname, 'scripts', 'run-cock-size-bot.cjs'),
      cwd: __dirname,
      interpreter: 'node',
      exec_mode: 'fork',
      watch: false,
      autorestart: true,
      min_uptime: '10s',
      restart_delay: 5000,
      max_restarts: 20,
      kill_timeout: 10000,
      time: true,
      out_file: path.join(__dirname, 'logs', 'cock-size-bot-out.log'),
      error_file: path.join(__dirname, 'logs', 'cock-size-bot-error.log'),
    },
  ],
};
