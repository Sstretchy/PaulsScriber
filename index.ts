import 'dotenv/config';

import { main } from './src/main';

void main().catch((error) => {
  console.error('Startup failed:', error);
  process.exitCode = 1;
});
