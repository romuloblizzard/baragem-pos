import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Manager from './pages/Manager';
import Waiter from './pages/Waiter';
import Home from './pages/Home';
import Login from './pages/Login';
import Menu from './pages/Menu';
import DigitalMenu from './pages/DigitalMenu';
import MenuConfig from './pages/MenuConfig';
import PrintQueue from './pages/PrintQueue';
import { api } from './services/api';
import { supabase } from './services/supabase';

export default function App() {
  const [userRole, setUserRole] = useState<'admin' | 'waiter' | 'employee' | null>(null);
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [requiresForceAuthPin, setRequiresForceAuthPin] = useState<string | null>(null);

  useEffect(() => {
    const role = localStorage.getItem('pos_role') as 'admin' | 'waiter' | 'employee' | null;
    const loginTime = localStorage.getItem('pos_login_time');
    const employeeId = localStorage.getItem('pos_employee_id');
    const deviceId = localStorage.getItem('pos_device_id');
    const isPrintRoute = window.location.pathname === '/print';

    // Check if login was from today (Na rota /print da impressora, não derruba na virada de meia-noite)
    let isToday = false;
    if (loginTime) {
      const loginDate = new Date(parseInt(loginTime));
      const today = new Date();
      isToday = isPrintRoute ? true : (loginDate.toDateString() === today.toDateString());
    }

    if ((role === 'admin' || role === 'waiter' || role === 'employee') && isToday && employeeId && deviceId) {
      setUserRole(role);

      // Valida sessão real no Supabase + papel real e status ativo no banco (impede adulteração via localStorage!)
      let cancelled = false;
      (async () => {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (cancelled) return;
          if (!session?.user?.id) {
            handleLogout(true);
            return;
          }
          const { data: empRow } = await supabase
            .from('employees')
            .select('role, active, name')
            .eq('auth_id', session.user.id)
            .maybeSingle();
          if (cancelled) return;
          if (!empRow || empRow.active === false) {
            setLoginError('Sua conta foi bloqueada ou desconectada.');
            handleLogout(true);
            return;
          }
          if (empRow.role !== role) {
            localStorage.setItem('pos_role', empRow.role);
            setUserRole(empRow.role);
          }
        } catch {
          // Em oscilação momentânea de rede, mantém sessão atual sem derrubar o bar
        }
      })();

      // Initialize activity time if missing
      if (!localStorage.getItem('pos_last_activity')) {
        localStorage.setItem('pos_last_activity', Date.now().toString());
      }

      const updateActivity = () => {
        localStorage.setItem('pos_last_activity', Date.now().toString());
      };

      // Listen to interactions
      window.addEventListener('click', updateActivity);
      window.addEventListener('keydown', updateActivity);
      window.addEventListener('touchstart', updateActivity);

      // Check inactivity every minute (3 hours = 10800000 ms) — DESATIVADO no terminal /print (fila de impressão)
      const INACTIVITY_LIMIT_MS = 3 * 60 * 60 * 1000;
      const inactivityInterval = isPrintRoute ? null : setInterval(() => {
        if (window.location.pathname === '/print') return;
        const lastActivity = parseInt(localStorage.getItem('pos_last_activity') || Date.now().toString());
        if (Date.now() - lastActivity > INACTIVITY_LIMIT_MS) {
          handleLogout(false);
          alert("Sessão expirada por inatividade (mais de 3 horas). Por favor, faça login novamente.");
        }
      }, 60000);

      // Subscribe to eviction — DESATIVADO na rota /print e, quando expulso, NÃO limpa current_device_id do novo aparelho!
      const unsubscribe = isPrintRoute
        ? () => {}
        : api.subscribeToEviction(employeeId, deviceId, () => {
            if (window.location.pathname === '/print') return;
            setLoginError('Sua sessão foi encerrada porque este usuário conectou em outro dispositivo.');
            handleLogout(true);
          });
      return () => {
        cancelled = true;
        unsubscribe();
        window.removeEventListener('click', updateActivity);
        window.removeEventListener('keydown', updateActivity);
        window.removeEventListener('touchstart', updateActivity);
        if (inactivityInterval) clearInterval(inactivityInterval);
      };
    } else {
      // Force logout if not today or no login time
      handleLogout(true);
    }
  }, [userRole]);

  const handleLogin = async (pin: string, force: boolean = false) => {
    setIsLoggingIn(true);
    setLoginError('');
    try {
      const result = await api.loginWithPin(pin, force);
      if (result.success) {
        localStorage.setItem('pos_role', result.role);
        localStorage.setItem('pos_employee_name', result.name);
        localStorage.setItem('pos_employee_id', result.employee_id);
        localStorage.setItem('pos_login_time', Date.now().toString());
        localStorage.setItem('pos_last_activity', Date.now().toString());
        setRequiresForceAuthPin(null);
        setLoginError('');
        setUserRole(result.role);
      } else if (result.requiresForce) {
        setRequiresForceAuthPin(pin);
      } else {
        setLoginError(result.error);
      }
    } catch (err) {
      console.error('Login error:', err);
      setLoginError('Erro de conexão ao validar o PIN.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async (wasEvicted: boolean = false) => {
    try {
      const employeeId = localStorage.getItem('pos_employee_id');
      const deviceId = localStorage.getItem('pos_device_id');
      // Só limpa current_device_id no banco se foi logout voluntário deste mesmo aparelho (não quando derrubado por outro!)
      if (!wasEvicted && employeeId) {
        await api.logout(employeeId, deviceId || undefined);
      } else {
        // Sempre encerra o JWT local no Supabase Auth mesmo quando expulso ou bloqueado
        await supabase.auth.signOut();
      }
    } catch (e) {
      console.error(e);
    }
    setUserRole(null);
    localStorage.removeItem('pos_role');
    localStorage.removeItem('pos_employee_name');
    localStorage.removeItem('pos_login_time');
    localStorage.removeItem('pos_employee_id');
    localStorage.removeItem('pos_last_activity');
  };

  // Define route protection component
  const ProtectedAdminRoute = ({ children }: { children: React.ReactNode }) => {
    if (userRole !== 'admin') {
      return <Navigate to="/waiter" replace />;
    }
    return <>{children}</>;
  };

  // Rota de impressão: permite Gerente (admin) e conta dedicada de Impressora (employee)
  const ProtectedPrintRoute = ({ children }: { children: React.ReactNode }) => {
    if (userRole !== 'admin' && userRole !== 'employee') {
      return <Navigate to="/waiter" replace />;
    }
    return <>{children}</>;
  };

  const ProtectedApp = () => {
    if (!userRole) {
      return (
        <Login
          onLogin={handleLogin}
          error={loginError}
          isLoading={isLoggingIn}
          requiresForcePin={requiresForceAuthPin}
          onCancelForce={() => {
            setRequiresForceAuthPin(null);
            setLoginError('');
          }}
        />
      );
    }

    return (
      <Routes>
        <Route path="/" element={<Home onLogout={handleLogout} />} />
        <Route
          path="/manager/*"
          element={
            <ProtectedAdminRoute>
              <Manager />
            </ProtectedAdminRoute>
          }
        />
        <Route path="/waiter/*" element={<Waiter />} />
        <Route path="/print" element={<ProtectedPrintRoute><PrintQueue /></ProtectedPrintRoute>} />
        <Route path="/menu-config" element={<ProtectedAdminRoute><MenuConfig /></ProtectedAdminRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  };

  return (
    <BrowserRouter>
      <Routes>
        {/* Rota pública do Cardápio Digital (Acessível via QR Code) */}
        <Route path="/menu" element={<Menu />} />
        <Route path="/cardapio" element={<DigitalMenu />} />
        
        {/* Todas as outras rotas são protegidas pelo PIN */}
        <Route path="*" element={<ProtectedApp />} />
      </Routes>
    </BrowserRouter>
  );
}

