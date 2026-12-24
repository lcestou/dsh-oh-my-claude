/** Whether a window counts against a session on `model`. One not scoped to a model counts against
 *  every session; one scoped to a model counts when every word of that model's name is a whole word
 *  of the session's model id (`Fable` in `claude-fable-5-1`), so a short name cannot match inside
 *  a longer one. Never when the session's model is unknown. */
export declare function bindsModel(w: {
    label: string;
    model?: string;
}, model: string | undefined): boolean;
