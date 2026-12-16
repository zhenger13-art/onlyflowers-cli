// Last line of defense for diagnostics. Never log raw API payloads.
export function redact(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[a-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/ofc_cli_[a-z0-9._~+/=-]+/gi, '[REDACTED]')
    .replace(/(?<![\dA-Za-z_])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![\dA-Za-z_])/g, '[REDACTED]')
    .replace(/((?:address(?:_?line\d?)?|地址)["']?\s*[:=：]\s*["']?)[^"'\r\n}]+/gi, '$1[REDACTED]')
    .replace(/[\p{Script=Han}]{1,50}(?:路|街|巷|弄|道|胡同|小区|村)[^"'\r\n，,。;；}]{0,100}(?:号|栋|幢|室|楼|单元)[^"'\r\n，,。;；}]*/gu, '[REDACTED]')
    .replace(/\b\d{1,6} (?:[a-z0-9.-]+ ){1,6}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd)\b[^"'\r\n,;}]*/gi, '[REDACTED]')
}
