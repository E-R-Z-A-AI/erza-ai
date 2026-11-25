// GitHub's anchor rule, so the same #heading works on GitHub and in the app.
export const headingSlug = (text: string): string => text.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
