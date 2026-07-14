import { TradingApp } from "../../../components/trading-app";
export default async function TradePage({params}:{params:Promise<{id:string}>}){const {id}=await params;return <TradingApp view="trade" tradeId={id}/>}
