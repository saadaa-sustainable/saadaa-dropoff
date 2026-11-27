import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';

export const allowedDomain = (process.env.ALLOWED_EMAIL_DOMAIN || 'saadaa.in').toLowerCase();

export const authConfigured = Boolean(
  process.env.AUTH_SECRET && process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
);

export function isAllowedEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.toLowerCase().endsWith('@' + allowedDomain));
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      // hd only pre-selects the Workspace domain in Google's picker; the signIn
      // callback below is what actually enforces it.
      authorization: { params: { hd: allowedDomain, prompt: 'select_account' } },
    }),
  ],
  pages: { signIn: '/signin', error: '/signin' },
  callbacks: {
    signIn({ profile }) {
      return profile?.email_verified === true && isAllowedEmail(profile.email);
    },
  },
});
