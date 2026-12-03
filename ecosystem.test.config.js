// pm2 config for the TEST ERP (docs/TEST_ERP.md): a second copy of the ERP on
// the same server as the live one, for trying the online store.
//
// Kept small so it never starves the live ERP (8 GB host, live ERP uses 2
// workers): one worker, recycled at ~700 MB, port 3001, its own folder.
module.exports = {
  apps: [
    {
      name: 'deed-erp-test',
      cwd: '/var/www/deed-erp-test',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3001',
      exec_mode: 'fork',
      instances: 1,
      max_memory_restart: '700M',
      node_args: '--max-old-space-size=640',
      kill_timeout: 10000,
      min_uptime: '30s',
      max_restarts: 20,
      env: {
        NODE_ENV: 'production',
        PORT: '3001',
        DEED_ENV: 'test',
      },
    },
  ],
}
