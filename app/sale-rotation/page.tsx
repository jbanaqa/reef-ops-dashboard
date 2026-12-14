import SaleRotationManager from "./SaleRotationManager";
import "./sale-rotation.css";

export default function SaleRotationPage() {
  return <div className="page-stack sale-rotation-page">
    <header className="page-header sale-page-header">
      <div>
        <h1 className="page-title">Sale rotation</h1>
        <p className="page-description">Manage discounts and the Sale collection at Macroalgae Farms.</p>
      </div>
      <nav aria-label="Sale sections">
        <a href="#next-rotation">Next rotation</a>
        <a href="#product-pool">Product pool</a>
        <a href="#sale-history">History</a>
      </nav>
    </header>
    <SaleRotationManager />
  </div>;
}
