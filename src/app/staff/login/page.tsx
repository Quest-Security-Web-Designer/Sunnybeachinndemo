import LoginForm from "./LoginForm";
export default function Login() {
  return (
    <main className="wrap" style={{ maxWidth: 420 }}>
      <div className="card"><h1>Staff sign in</h1><LoginForm /></div>
    </main>
  );
}
