import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · AGOVA' };

export default function SignInPage() {
  return (
    <main>
      <h1>Sign in to AGOVA</h1>
      <SignInForm />
      <p>AGOVA accounts are invite-only for now. Ask your administrator for access.</p>
    </main>
  );
}
