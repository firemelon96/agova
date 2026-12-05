import Link from 'next/link';

export default function HomePage() {
  return (
    <main>
      <h1>AGOVA</h1>
      <p>Booking and scheduling for service businesses. Under construction.</p>
      <ul>
        <li>
          <Link href="/sign-in">Sign in</Link>
        </li>
        <li>
          <Link href="/account">Account</Link>
        </li>
        <li>
          <Link href="/status">System status</Link>
        </li>
      </ul>
    </main>
  );
}
