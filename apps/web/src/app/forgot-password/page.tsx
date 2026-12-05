import Link from 'next/link';
import { ForgotPasswordForm } from './forgot-password-form';

export const metadata = { title: 'Forgot password · AGOVA' };

export default function ForgotPasswordPage() {
  return (
    <main>
      <h1>Forgot your password?</h1>
      <p>Enter your account email. We will send you a link to choose a new password.</p>
      <ForgotPasswordForm />
      <p>
        <Link href="/sign-in">Back to sign in</Link>
      </p>
    </main>
  );
}
