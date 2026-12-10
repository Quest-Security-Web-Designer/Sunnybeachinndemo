// Minimal stand-in for next/navigation in the node:test suite (see tests/preload.cjs).
class NavigationStub extends Error {}
module.exports = {
  redirect(url) { throw new NavigationStub(`redirect(${url})`); },
  permanentRedirect(url) { throw new NavigationStub(`redirect(${url})`); },
  notFound() { throw new NavigationStub("notFound()"); },
};
