/** `message` wrapped in the translated explanation when it is the CLI's accept-program refusal,
 *  else `message` unchanged. `host` names the machine whose terminal must run the command. */
export declare function withAcceptProgram(message: string, host: string): string;
