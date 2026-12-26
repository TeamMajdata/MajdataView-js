import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import Demo from './Demo';
import FrameCheck from './FrameCheck';

const Page = new URLSearchParams(location.search).get('frames') === '1' ? FrameCheck : Demo;
createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
