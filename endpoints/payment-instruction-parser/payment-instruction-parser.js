const { createHandler } = require("@app-core/server");
const { appLogger } = require('@app-core/logger');
const parsePaymentInstructions = require("@app/services/payment-instruction-parser/payment-instruction-parser");

module.exports = createHandler({
    path: '/payment-instructions',
    method: 'post',
    middlewares: [],
    async onResponseEnd(rc, rs) {
        appLogger.info({ requestContext: rc, response: rs }, 'payment-instructions-completed');
    },
    async handler(rc, helpers) {
        const payload = rc.body;

        const response = await parsePaymentInstructions(payload);

        return {
            status: (response.status == 'failed') ? helpers.http_statuses.HTTP_400_BAD_REQUEST : helpers.http_statuses.HTTP_200_OK,
            data: response,
        };
    },
})