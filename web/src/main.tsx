import { useEffect, useRef } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { createRoot } from 'react-dom/client';
import { EvalPage, Artifacts } from './admin';
import { Workbench } from './workbench';
import { Case } from './case';
import './styles.css';

function Navigation() {
  const menu = useRef<HTMLDetailsElement>(null);
  const location = useLocation();
  const maintenanceActive = ['/eval', '/artifacts'].includes(location.pathname);
  useEffect(() => {
    if (menu.current) menu.current.open = false;
  }, [location.pathname]);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  return <nav aria-label="主导航">
    <NavLink to="/workbench">核验工作台</NavLink>
    <details className={'maintenance-menu' + (maintenanceActive ? ' active' : '')} ref={menu}
      onKeyDown={event => {
        if (event.key === 'Escape' && menu.current?.open) {
          menu.current.open = false;
          menu.current.querySelector('summary')?.focus();
          event.stopPropagation();
        }
      }}>
      <summary>验收与维护</summary>
      <div className="maintenance-links">
        <NavLink to="/eval" onClick={() => { if (menu.current) menu.current.open = false; }}>离线评测</NavLink>
        <NavLink to="/artifacts" onClick={() => { if (menu.current) menu.current.open = false; }}>交付资料</NavLink>
      </div>
    </details>
  </nav>;
}

function App() {
  return <BrowserRouter><header><Link className="brand" to="/workbench"><span className="brand-icon">核</span><strong>供应链金融<span>贸易背景真实性核验 V2</span></strong></Link>
    <Navigation /></header>
    <Routes><Route path="/" element={<Workbench />} /><Route path="/workbench" element={<Workbench />} /><Route path="/case/:taskId" element={<Case />} />
      <Route path="/eval" element={<EvalPage />} /><Route path="/artifacts" element={<Artifacts />} />
      <Route path="*" element={<main className="card"><h1>页面不存在</h1><Link to="/workbench">返回工作台</Link></main>} /></Routes>
  </BrowserRouter>;
}
createRoot(document.getElementById('root')!).render(<App />);
