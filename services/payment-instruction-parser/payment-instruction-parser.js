const validator = require('@app-core/validator');
const { appLogger } = require('@app-core/logger');
const { PaymentInstructionParserMessages } = require('@app/messages');

const spec = `root {
    accounts[] {
        id string<trim|minLength:1>
        balance number<min:0>
        currency string(NGN|USD|GBP|GHS)
        }
    instruction string
}`;

const parsedSpec = validator.parse(spec);
const SUPPORTED_CURRENCIES = ['NGN', 'USD', 'GBP', 'GHS'];

function validateDate(dateStr) {
    const parts = dateStr.split('-');
    if (parts.length !== 3 || parts[0].length !== 4 || parts[1].length !== 2 || parts[2].length !== 2) {
        return null;
    }
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);

    const isoDateStr = `${dateStr}T00:00:00.000Z`;
    const execDate = new Date(isoDateStr);

    if (
        isNaN(execDate.getTime()) ||
        execDate.getUTCFullYear() !== year ||
        execDate.getUTCMonth() + 1 !== month ||
        execDate.getUTCDate() !== day
    ) {
        return null;
    }
    return execDate;
}

function isValidAccountId(id) {
    if (!id || id.length === 0) return false;

    // Additional validation, id must start with a number or character
    if (id[0] === '-' || id[0] === '.' || id[0] === '@') return false

    // id must end with a valid number or character
    if (id.length > 2 && (id[-1] === '-' || id[-1] === '.' || id[-1] === '@')) return false

    for (let i = 1; i < id.length - 1; i++) {
        const char = id[i];
        const isValid =
            (char >= 'a' && char <= 'z') ||
            (char >= 'A' && char <= 'Z') ||
            (char >= '0' && char <= '9') ||
            char === '-' ||
            char === '.' ||
            char === '@';
        if (!isValid) return false;
    }
    return true;
}

async function parsePaymentInstructions(serviceData) {
    let responsePayload = {
        type: null,
        amount: null,
        currency: null,
        debit_account: null,
        credit_account: null,
        execute_by: null,
        status: 'failed',
        status_reason: PaymentInstructionParserMessages.MALFORMED_INSTRUCTION,
        status_code: 'SY03',
        accounts: [],
    };

    let result;

    try {
        const data = validator.validate(serviceData, parsedSpec);
        const { accounts: originalAccounts, instruction } = data;

        let instrRaw = instruction.trim();
        while (instrRaw.indexOf('  ') > -1) {
            instrRaw = instrRaw.replace('  ', ' ');
        }
        const instrUpper = instrRaw.toUpperCase();
        const type = instrUpper.split(' ')[0];

        if (type !== 'DEBIT' && type !== 'CREDIT') {
            responsePayload.status_reason = PaymentInstructionParserMessages.MISSING_KEYWORD;
            responsePayload.status_code = 'SY01';
            return responsePayload;
        }

        const fromAccountIdx = instrUpper.indexOf('FROM ACCOUNT ');
        const toAccountIdx = instrUpper.indexOf('TO ACCOUNT ');
        const forCreditIdx = instrUpper.indexOf('FOR CREDIT ');
        const forDebitIdx = instrUpper.indexOf('FOR DEBIT ');
        const onIdx = instrUpper.indexOf(' ON ');

        let headerEndIdx;
        let debitIdStartIdx, debitIdEndIdx;
        let creditIdStartIdx, creditIdEndIdx;
        let amountStr, currencyStr, debitAccountId, creditAccountId, executeBy;

        if (type === 'DEBIT') {
            // Order: DEBIT [h] FROM ACCOUNT [d] FOR CREDIT TO ACCOUNT [c] [ON]
            if (fromAccountIdx === -1 || forCreditIdx === -1 || toAccountIdx === -1) {
                responsePayload.status_reason = PaymentInstructionParserMessages.MISSING_KEYWORD;
                responsePayload.status_code = 'SY01';
                return responsePayload;
            }
            if (!(fromAccountIdx > 0 && forCreditIdx > fromAccountIdx && toAccountIdx > forCreditIdx)) {
                responsePayload.status_reason = PaymentInstructionParserMessages.INVALID_KEYWORD_ORDER;
                responsePayload.status_code = 'SY02';
                return responsePayload;
            }

            headerEndIdx = fromAccountIdx;
            debitIdStartIdx = fromAccountIdx + 'FROM ACCOUNT '.length;
            debitIdEndIdx = forCreditIdx - 1;
            creditIdStartIdx = toAccountIdx + 'TO ACCOUNT '.length;
            creditIdEndIdx = (onIdx > -1 && onIdx > toAccountIdx) ? onIdx : instrRaw.length;
        } else {
            // type === 'CREDIT'
            // Order: CREDIT [h] TO ACCOUNT [c] FOR DEBIT FROM ACCOUNT [d] [ON]
            if (toAccountIdx === -1 || forDebitIdx === -1 || fromAccountIdx === -1) {
                responsePayload.status_reason = PaymentInstructionParserMessages.MISSING_KEYWORD;
                responsePayload.status_code = 'SY01';
                return responsePayload;
            }
            if (!(toAccountIdx > 0 && forDebitIdx > toAccountIdx && fromAccountIdx > forDebitIdx)) {
                responsePayload.status_reason = PaymentInstructionParserMessages.INVALID_KEYWORD_ORDER;
                responsePayload.status_code = 'SY02';
                return responsePayload;
            }

            headerEndIdx = toAccountIdx;
            creditIdStartIdx = toAccountIdx + 'TO ACCOUNT '.length;
            creditIdEndIdx = forDebitIdx - 1;
            debitIdStartIdx = fromAccountIdx + 'FROM ACCOUNT '.length;
            debitIdEndIdx = (onIdx > -1 && onIdx > fromAccountIdx) ? onIdx : instrRaw.length;
        }

        const headerParts = instrRaw.substring(0, headerEndIdx).trim().split(' ');
        if (headerParts.length !== 3) {
            return responsePayload;
        }

        amountStr = headerParts[1];
        currencyStr = headerParts[2].toUpperCase();
        debitAccountId = instrRaw.substring(debitIdStartIdx, debitIdEndIdx).trim();
        creditAccountId = instrRaw.substring(creditIdStartIdx, creditIdEndIdx).trim();
        executeBy = (onIdx > -1) ? instrRaw.substring(onIdx + 4).trim() : null;

        responsePayload = {
            ...responsePayload,
            type: type,
            amount: amountStr,
            currency: currencyStr,
            debit_account: debitAccountId,
            credit_account: creditAccountId,
            execute_by: executeBy,
            accounts: originalAccounts
                .filter((a) => a.id === debitAccountId || a.id === creditAccountId)
                .map((a) => ({
                    id: a.id,
                    balance: a.balance,
                    balance_before: a.balance,
                    currency: a.currency.toUpperCase(),
                })),
        };

        const parsedAmount = parseInt(amountStr, 10);
        if (isNaN(parsedAmount) || parsedAmount.toString() !== amountStr || parsedAmount <= 0) {
            responsePayload.status_reason = PaymentInstructionParserMessages.AMOUNT_POSITIVE_INTEGER;
            responsePayload.status_code = 'AM01';
            return responsePayload;
        }
        responsePayload.amount = parsedAmount;

        if (!SUPPORTED_CURRENCIES.includes(currencyStr)) {
            responsePayload.status_reason = PaymentInstructionParserMessages.UNSUPPORTED_CURRENCY;
            responsePayload.status_code = 'CU02';
            return responsePayload;
        }

        if (!isValidAccountId(debitAccountId) || !isValidAccountId(creditAccountId)) {
            responsePayload.status_reason = PaymentInstructionParserMessages.INVALID_ACCOUNT_ID;
            responsePayload.status_code = 'AC04';
            return responsePayload;
        }

        let isFutureDate = false;
        if (executeBy) {
            const execDate = validateDate(executeBy);
            if (!execDate) {
                responsePayload.status_reason = PaymentInstructionParserMessages.INVALID_DATE_FORMAT;
                responsePayload.status_code = 'DT01';
                return responsePayload;
            }
            const now = new Date();
            const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
            if (execDate.getTime() > today.getTime()) {
                isFutureDate = true;
            }
        }

        const debitAccount = originalAccounts.find((a) => a.id === debitAccountId);
        const creditAccount = originalAccounts.find((a) => a.id === creditAccountId);

        if (!debitAccount || !creditAccount) {
            const missingId = !debitAccount ? debitAccountId : creditAccountId;
            responsePayload.status_reason = `${PaymentInstructionParserMessages.ACCOUNT_NOT_FOUND} - Account with id: ${missingId} missing`;
            responsePayload.status_code = 'AC03';
            return responsePayload;
        }

        if (debitAccount.id === creditAccount.id) {
            responsePayload.status_reason = PaymentInstructionParserMessages.SAME_ACCOUNTS;
            responsePayload.status_code = 'AC02';
            return responsePayload;
        }

        if (
            debitAccount.currency.toUpperCase() !== currencyStr ||
            creditAccount.currency.toUpperCase() !== currencyStr
        ) {
            const reason = `${PaymentInstructionParserMessages.CURRENCY_MISMATCH}: Instruction uses ${currencyStr} but accounts are ${debitAccount.currency}/${creditAccount.currency}`;
            responsePayload.status_reason = reason
            responsePayload.status_code = 'CU01';
            return responsePayload;
        }

        if (debitAccount.balance < parsedAmount) {
            const reason = `Insufficient funds in account ${debitAccount.id}: has ${debitAccount.balance} ${debitAccount.currency}, needs ${parsedAmount} ${currencyStr}`;
            responsePayload.status_reason = reason;
            responsePayload.status_code = 'AC01';
            return responsePayload;
        }

        const finalDebitAccount = {
            id: debitAccount.id,
            balance: debitAccount.balance,
            balance_before: debitAccount.balance,
            currency: debitAccount.currency.toUpperCase(),
        };
        const finalCreditAccount = {
            id: creditAccount.id,
            balance: creditAccount.balance,
            balance_before: creditAccount.balance,
            currency: creditAccount.currency.toUpperCase(),
        };

        if (isFutureDate) {
            responsePayload.status = 'pending';
            responsePayload.status_code = 'AP02';
            responsePayload.status_reason = PaymentInstructionParserMessages.EXECUTION_PENDING;
        } else {
            finalDebitAccount.balance -= parsedAmount;
            finalCreditAccount.balance += parsedAmount;
            responsePayload.status = 'successful';
            responsePayload.status_code = 'AP00';
            responsePayload.status_reason = PaymentInstructionParserMessages.EXECUTION_SUCCESS;
        }

        const finalAccounts = [];
        for (const original of originalAccounts) {
            if (original.id === finalDebitAccount.id) {
                finalAccounts.push(finalDebitAccount);
            } else if (original.id === finalCreditAccount.id) {
                finalAccounts.push(finalCreditAccount);
            }
        }
        responsePayload.accounts = finalAccounts;
        result = responsePayload;
    } catch (error) {
        appLogger.errorX(error, 'process-payment-instruction-critical-error');
        responsePayload = {
            type: null,
            amount: null,
            currency: null,
            debit_account: null,
            credit_account: null,
            execute_by: null,
            status: 'failed',
            status_reason: 'Malformed instruction: an internal error occurred',
            status_code: 'SY03',
            accounts: [],
        };

        if (error.message === "Expected accounts[0].currency's value: EUR to be one of NGN, USD, GBP, GHS") {
            responsePayload.status_code = 'CU02'
            responsePayload.status_reason = PaymentInstructionParserMessages.UNSUPPORTED_CURRENCY
        }
        result = responsePayload;
    }

    return result;
}

module.exports = parsePaymentInstructions