import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import MatchCentre from './pages/MatchCentre.jsx';
import { AuthProvider } from './context/AuthContext.jsx';

function NotFound() {
  return <main className="page-wrap not-found"><span className="eyebrow">OUT OF PLAY</span><h1>That page isn’t on the pitch.</h1><a href="/">Return to live matches</a></main>;
}

export default function App() {
  return <AuthProvider><BrowserRouter><Navbar /><Routes>
    <Route path="/" element={<Home />} /><Route path="/login" element={<Login />} /><Route path="/signup" element={<Signup />} />
    <Route path="/match/:id" element={<MatchCentre />} /><Route path="/match" element={<Navigate to="/match/demo" replace />} /><Route path="*" element={<NotFound />} />
  </Routes><footer className="site-footer"><span className="brand-mark">K</span><span>Krikbuzz Live</span><span>Cricket, in the moment.</span></footer></BrowserRouter></AuthProvider>;
}
