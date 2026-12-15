// Additional directives for map tiles and workers on top of Helmet’s site-wide policy.
const CSP_DIRECTIVES = Object.freeze({
    'img-src': ["'self'", 'data:', 'blob:', 'https://maps-cartes.services.geo.ca'],
    'connect-src': ["'self'", 'https://maps-cartes.services.geo.ca'],
    'worker-src': ["'self'", 'blob:']
});

module.exports = { CSP_DIRECTIVES };
