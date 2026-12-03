function forwardLegacyLink() {
  const { hash, search } = location;
  if (new URLSearchParams(search).has('auth') || (hash && hash !== '#projects')) {
    location.replace('/socials' + search + hash);
  }
}

forwardLegacyLink();
addEventListener('hashchange', forwardLegacyLink);
