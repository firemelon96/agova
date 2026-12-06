import { AuthCard } from '@/components/auth-card';
import { TextLink } from '@/components/text-link';
import { ForgotPasswordForm } from './forgot-password-form';

export const metadata = { title: 'Forgot password · AGOVA' };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your account email. We will send you a link to choose a new password."
      footer={<TextLink href="/sign-in">Back to sign in</TextLink>}
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
