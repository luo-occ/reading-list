export function log(message: string, data?: unknown) {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${message}`, data ? JSON.stringify(data, null, 2) : '');
}

export function errLog(context: string, message: string) {
  const timestamp = new Date().toISOString();
  console.error(`[${timestamp}] [ERROR] [${context}] ${message}`);
}

