import { Navigate, Route, Routes } from 'react-router-dom';
import {
  ClosedPage,
  ConfirmationPage,
  LiveQueueGate,
  PublicStateGateway,
  RegistrationGate,
} from './public.jsx';
import StaffApp from './staff.jsx';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<PublicStateGateway />} />
      <Route path="/register" element={<RegistrationGate />} />
      <Route path="/confirmation" element={<ConfirmationPage />} />
      <Route path="/queue" element={<LiveQueueGate />} />
      <Route path="/closed" element={<ClosedPage />} />
      <Route path="/staff" element={<StaffApp />} />
      <Route path="/staff/*" element={<StaffApp />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
