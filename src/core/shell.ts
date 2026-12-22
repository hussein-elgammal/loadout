/** One word for sh, bash or zsh. Nothing inside single quotes is special except the quote itself. */
export const posixQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`
/** One string for PowerShell, which also treats the curly single quotes as quotes. */
export const psQuote = (value: string) => `'${value.replace(/['‘’‚‛]/g, '$&$&')}'`
