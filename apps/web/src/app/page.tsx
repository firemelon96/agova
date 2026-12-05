import Link from 'next/link';

export default function HomePage() {
  return (
    <main>
      <h1>AGOVA</h1>
      <p>Booking and scheduling for service businesses. Under construction.</p>
      <p>
        <Link href="/status">System status</Link>
      </p>
    </main>
  );
}
