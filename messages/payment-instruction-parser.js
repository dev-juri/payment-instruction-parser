module.exports = {
  EXECUTION_SUCCESS: 'Transaction executed successfully',
  EXECUTION_PENDING: 'Transaction scheduled for future execution',

  AMOUNT_POSITIVE_INTEGER: 'Amount must be a positive integer',

  CURRENCY_MISMATCH: 'Account currency mismatch',
  UNSUPPORTED_CURRENCY: 'Unsupported currency. Only NGN, USD, GBP, and GHS are supported',

  INSUFFICIENT_FUNDS: 'Insufficient funds in debit account',
  SAME_ACCOUNTS: 'Debit and credit accounts cannot be the same',
  ACCOUNT_NOT_FOUND: 'Account not found',
  INVALID_ACCOUNT_ID: 'Invalid account ID format',

  INVALID_DATE_FORMAT: 'Invalid date format. Must be YYYY-MM-DD',

  MISSING_KEYWORD: 'Missing required keyword',
  INVALID_KEYWORD_ORDER: 'Invalid keyword order',
  MALFORMED_INSTRUCTION: 'Malformed instruction: unable to parse keywords',
};