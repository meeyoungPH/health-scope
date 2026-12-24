/** Identify the app and the proxy that asks, without personal details. */
export function providerUserAgent(name) {
  return `healthscope-${name}-proxy/1.0`;
}
