export function detectIOS(navigatorRef = globalThis.navigator) {
  if (!navigatorRef) return false;
  const ua = navigatorRef.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) || (navigatorRef.platform === 'MacIntel' && navigatorRef.maxTouchPoints > 1)
  );
}
