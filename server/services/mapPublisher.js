// Only requests to the publisher use this boundary. The map worker also
// talks to PostgreSQL and object storage, which can return identical errors.
const TRANSIENT_HTTP = new Set([408, 425, 429, 500, 502, 503, 504]);
const TRANSIENT_CODES = new Set([
    'DOWNLOAD_RESPONSE_STALL', 'DOWNLOAD_BODY_STALL', 'DOWNLOAD_NETWORK', 'DOWNLOAD_DNS',
    'UPSTREAM_JSON_TIMEOUT', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ENETUNREACH',
    'EHOSTUNREACH', 'EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET'
]);

class MapPublisherError extends Error {
    constructor(cause) {
        super(cause.message, { cause });
        this.code = cause.code || 'DOWNLOAD_NETWORK';
        this.retryAfterMs = cause.retryAfterMs;
    }
}

async function readMapPublisher(request) {
    try {
        return await request();
    } catch (error) {
        const status = error.code === 'DOWNLOAD_HTTP' ? error.httpStatus
            : ['UPSTREAM_JSON_RETRY', 'UPSTREAM_JSON_STATUS'].includes(error.code)
                ? error.status : error.upstreamStatus;
        if (TRANSIENT_HTTP.has(Number(status)) || TRANSIENT_CODES.has(error.code) ||
            TRANSIENT_CODES.has(error.cause?.code) || error.name === 'TimeoutError') {
            throw new MapPublisherError(error);
        }
        throw error;
    }
}

module.exports = { MapPublisherError, readMapPublisher };
