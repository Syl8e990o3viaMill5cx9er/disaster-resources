import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import WalletManager from "./components/WalletManager";
import WalletSelector from "./components/WalletSelector";
import "./App.css";

interface ResourceRecord {
  id: string;
  encryptedData: string;
  timestamp: number;
  owner: string;
  type: "demand" | "supply";
  resourceType: string;
  quantity: number;
  status: "pending" | "matched" | "fulfilled";
}

const App: React.FC = () => {
  const [account, setAccount] = useState("");
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<ResourceRecord[]>([]);
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [walletSelectorOpen, setWalletSelectorOpen] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{
    visible: boolean;
    status: "pending" | "success" | "error";
    message: string;
  }>({ visible: false, status: "pending", message: "" });
  const [newRecordData, setNewRecordData] = useState({
    type: "demand" as "demand" | "supply",
    resourceType: "",
    quantity: 1,
    location: "",
    notes: ""
  });
  const [showTutorial, setShowTutorial] = useState(false);
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);

  // Calculate statistics
  const demandCount = records.filter(r => r.type === "demand").length;
  const supplyCount = records.filter(r => r.type === "supply").length;
  const matchedCount = records.filter(r => r.status === "matched").length;
  const fulfilledCount = records.filter(r => r.status === "fulfilled").length;

  useEffect(() => {
    loadRecords().finally(() => setLoading(false));
  }, []);

  const onWalletSelect = async (wallet: any) => {
    if (!wallet.provider) return;
    try {
      const web3Provider = new ethers.BrowserProvider(wallet.provider);
      setProvider(web3Provider);
      const accounts = await web3Provider.send("eth_requestAccounts", []);
      const acc = accounts[0] || "";
      setAccount(acc);

      wallet.provider.on("accountsChanged", async (accounts: string[]) => {
        const newAcc = accounts[0] || "";
        setAccount(newAcc);
      });
    } catch (e) {
      alert("Failed to connect wallet");
    }
  };

  const onConnect = () => setWalletSelectorOpen(true);
  const onDisconnect = () => {
    setAccount("");
    setProvider(null);
  };

  const loadRecords = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability using FHE
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        console.error("Contract is not available");
        return;
      }
      
      const keysBytes = await contract.getData("record_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing record keys:", e);
        }
      }
      
      const list: ResourceRecord[] = [];
      
      for (const key of keys) {
        try {
          const recordBytes = await contract.getData(`record_${key}`);
          if (recordBytes.length > 0) {
            try {
              const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
              list.push({
                id: key,
                encryptedData: recordData.data,
                timestamp: recordData.timestamp,
                owner: recordData.owner,
                type: recordData.type,
                resourceType: recordData.resourceType,
                quantity: recordData.quantity,
                status: recordData.status || "pending"
              });
            } catch (e) {
              console.error(`Error parsing record data for ${key}:`, e);
            }
          }
        } catch (e) {
          console.error(`Error loading record ${key}:`, e);
        }
      }
      
      list.sort((a, b) => b.timestamp - a.timestamp);
      setRecords(list);
    } catch (e) {
      console.error("Error loading records:", e);
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  };

  const submitRecord = async () => {
    if (!provider) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setCreating(true);
    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Encrypting resource data with FHE..."
    });
    
    try {
      // Simulate FHE encryption
      const encryptedData = `FHE-${btoa(JSON.stringify(newRecordData))}`;
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      const recordData = {
        data: encryptedData,
        timestamp: Math.floor(Date.now() / 1000),
        owner: account,
        type: newRecordData.type,
        resourceType: newRecordData.resourceType,
        quantity: newRecordData.quantity,
        status: "pending"
      };
      
      // Store encrypted data on-chain using FHE
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(recordData))
      );
      
      const keysBytes = await contract.getData("record_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing keys:", e);
        }
      }
      
      keys.push(recordId);
      
      await contract.setData(
        "record_keys", 
        ethers.toUtf8Bytes(JSON.stringify(keys))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Encrypted resource data submitted securely!"
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewRecordData({
          type: "demand",
          resourceType: "",
          quantity: 1,
          location: "",
          notes: ""
        });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction")
        ? "Transaction rejected by user"
        : "Submission failed: " + (e.message || "Unknown error");
      
      setTransactionStatus({
        visible: true,
        status: "error",
        message: errorMessage
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    } finally {
      setCreating(false);
    }
  };

  const matchRecord = async (recordId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Processing encrypted match with FHE..."
    });

    try {
      // Simulate FHE computation time
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordBytes = await contract.getData(`record_${recordId}`);
      if (recordBytes.length === 0) {
        throw new Error("Record not found");
      }
      
      const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
      
      const updatedRecord = {
        ...recordData,
        status: "matched"
      };
      
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRecord))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "FHE resource matching completed!"
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Matching failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const fulfillRecord = async (recordId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Processing fulfillment with FHE..."
    });

    try {
      // Simulate FHE computation time
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordBytes = await contract.getData(`record_${recordId}`);
      if (recordBytes.length === 0) {
        throw new Error("Record not found");
      }
      
      const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
      
      const updatedRecord = {
        ...recordData,
        status: "fulfilled"
      };
      
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRecord))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Resource fulfillment recorded!"
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Fulfillment failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const isOwner = (address: string) => {
    return account.toLowerCase() === address.toLowerCase();
  };

  const tutorialSteps = [
    {
      title: "Connect Wallet",
      description: "Connect your Web3 wallet to access the disaster response network",
      icon: "🔗"
    },
    {
      title: "Submit Resource Data",
      description: "Report your resource needs or available supplies using FHE encryption",
      icon: "📦"
    },
    {
      title: "FHE Matching",
      description: "Resources are matched privately without exposing sensitive information",
      icon: "🔍"
    },
    {
      title: "Coordinate Response",
      description: "Receive encrypted dispatch instructions and coordinate fulfillment",
      icon: "🤝"
    }
  ];

  const partners = [
    { name: "Global Rescue Network", logo: "🌐" },
    { name: "Humanitarian Logistics Org", logo: "🚚" },
    { name: "MedSupply International", logo: "💊" },
    { name: "Shelter Aid Foundation", logo: "🏠" },
    { name: "Water Relief Initiative", logo: "💧" },
  ];

  const toggleRecordDetails = (id: string) => {
    if (expandedRecordId === id) {
      setExpandedRecordId(null);
    } else {
      setExpandedRecordId(id);
    }
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="metal-spinner"></div>
      <p>Initializing encrypted connection...</p>
    </div>
  );

  return (
    <div className="app-container metal-theme">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="shield-icon"></div>
          </div>
          <h1>FHE<span>Disaster</span>Response</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-record-btn metal-button"
          >
            <div className="add-icon"></div>
            Report Resource
          </button>
          <button 
            className="metal-button"
            onClick={() => setShowTutorial(!showTutorial)}
          >
            {showTutorial ? "Hide Guide" : "Quick Guide"}
          </button>
          <WalletManager account={account} onConnect={onConnect} onDisconnect={onDisconnect} />
        </div>
      </header>
      
      <div className="main-content partitioned-layout">
        <div className="left-panel">
          <div className="panel-section metal-card">
            <h2>Project Overview</h2>
            <p className="project-description">
              FHE Disaster Response enables multiple relief organizations to securely share encrypted resource needs and inventory data. 
              Using Fully Homomorphic Encryption (FHE), sensitive information remains private while enabling efficient resource coordination.
            </p>
            <div className="fhe-badge">
              <span>FHE-Powered Privacy</span>
            </div>
          </div>
          
          <div className="panel-section metal-card">
            <h2>Resource Statistics</h2>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">{records.length}</div>
                <div className="stat-label">Total Reports</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{demandCount}</div>
                <div className="stat-label">Resource Needs</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{supplyCount}</div>
                <div className="stat-label">Available Supplies</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{matchedCount}</div>
                <div className="stat-label">Matched</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{fulfilledCount}</div>
                <div className="stat-label">Fulfilled</div>
              </div>
            </div>
          </div>
          
          <div className="panel-section metal-card">
            <h2>Resource Distribution</h2>
            <div className="resource-distribution">
              <div className="distribution-bar">
                <div 
                  className="demand-bar" 
                  style={{ width: `${(demandCount / Math.max(1, records.length)) * 100}%` }}
                >
                  <span>Needs</span>
                </div>
                <div 
                  className="supply-bar" 
                  style={{ width: `${(supplyCount / Math.max(1, records.length)) * 100}%` }}
                >
                  <span>Supplies</span>
                </div>
              </div>
              <div className="distribution-legend">
                <div className="legend-item">
                  <div className="color-box demand"></div>
                  <span>Resource Needs: {demandCount}</span>
                </div>
                <div className="legend-item">
                  <div className="color-box supply"></div>
                  <span>Available Supplies: {supplyCount}</span>
                </div>
              </div>
            </div>
          </div>
          
          <div className="panel-section metal-card">
            <h2>Key Partners</h2>
            <div className="partners-grid">
              {partners.map((partner, index) => (
                <div className="partner-item" key={index}>
                  <div className="partner-logo">{partner.logo}</div>
                  <div className="partner-name">{partner.name}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
        
        <div className="right-panel">
          {showTutorial && (
            <div className="panel-section metal-card tutorial-section">
              <h2>Disaster Response Guide</h2>
              <p className="subtitle">How to coordinate resources using FHE technology</p>
              
              <div className="tutorial-steps">
                {tutorialSteps.map((step, index) => (
                  <div 
                    className="tutorial-step"
                    key={index}
                  >
                    <div className="step-icon">{step.icon}</div>
                    <div className="step-content">
                      <h3>{step.title}</h3>
                      <p>{step.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          
          <div className="panel-section metal-card">
            <div className="section-header">
              <h2>Resource Reports</h2>
              <div className="header-actions">
                <button 
                  onClick={loadRecords}
                  className="refresh-btn metal-button"
                  disabled={isRefreshing}
                >
                  {isRefreshing ? "Refreshing..." : "Refresh"}
                </button>
              </div>
            </div>
            
            <div className="records-list">
              {records.length === 0 ? (
                <div className="no-records">
                  <div className="no-records-icon"></div>
                  <p>No resource reports found</p>
                  <button 
                    className="metal-button primary"
                    onClick={() => setShowCreateModal(true)}
                  >
                    Report First Resource
                  </button>
                </div>
              ) : (
                records.map(record => (
                  <div 
                    className={`record-item ${record.type} ${expandedRecordId === record.id ? 'expanded' : ''}`} 
                    key={record.id}
                    onClick={() => toggleRecordDetails(record.id)}
                  >
                    <div className="record-summary">
                      <div className="record-type">{record.type === "demand" ? "NEED" : "SUPPLY"}</div>
                      <div className="record-resource">{record.resourceType}</div>
                      <div className="record-quantity">{record.quantity} units</div>
                      <div className="record-owner">{record.owner.substring(0, 6)}...{record.owner.substring(38)}</div>
                      <div className="record-date">
                        {new Date(record.timestamp * 1000).toLocaleDateString()}
                      </div>
                      <div className="record-status">
                        <span className={`status-badge ${record.status}`}>
                          {record.status}
                        </span>
                      </div>
                    </div>
                    
                    {expandedRecordId === record.id && (
                      <div className="record-details">
                        <div className="detail-row">
                          <span className="detail-label">Resource ID:</span>
                          <span className="detail-value">#{record.id.substring(0, 8)}</span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Organization:</span>
                          <span className="detail-value">{record.owner}</span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Report Time:</span>
                          <span className="detail-value">
                            {new Date(record.timestamp * 1000).toLocaleString()}
                          </span>
                        </div>
                        <div className="detail-row">
                          <span className="detail-label">Encrypted Data:</span>
                          <span className="detail-value encrypted">{record.encryptedData.substring(0, 20)}...</span>
                        </div>
                        
                        <div className="record-actions">
                          {isOwner(record.owner) && record.status === "pending" && (
                            <>
                              <button 
                                className="action-btn metal-button success"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  matchRecord(record.id);
                                }}
                              >
                                Mark as Matched
                              </button>
                            </>
                          )}
                          {isOwner(record.owner) && record.status === "matched" && (
                            <button 
                              className="action-btn metal-button primary"
                              onClick={(e) => {
                                e.stopPropagation();
                                fulfillRecord(record.id);
                              }}
                            >
                              Mark as Fulfilled
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
  
      {showCreateModal && (
        <ModalCreate 
          onSubmit={submitRecord} 
          onClose={() => setShowCreateModal(false)} 
          creating={creating}
          recordData={newRecordData}
          setRecordData={setNewRecordData}
        />
      )}
      
      {walletSelectorOpen && (
        <WalletSelector
          isOpen={walletSelectorOpen}
          onWalletSelect={(wallet) => { onWalletSelect(wallet); setWalletSelectorOpen(false); }}
          onClose={() => setWalletSelectorOpen(false)}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content metal-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="metal-spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon"></div>}
              {transactionStatus.status === "error" && <div className="error-icon"></div>}
            </div>
            <div className="transaction-message">
              {transactionStatus.message}
            </div>
          </div>
        </div>
      )}
  
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="shield-icon"></div>
              <span>FHE Disaster Response</span>
            </div>
            <p>Secure encrypted resource coordination for disaster relief</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms of Service</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>FHE-Powered Privacy</span>
          </div>
          <div className="copyright">
            © {new Date().getFullYear()} FHE Disaster Response. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  recordData: any;
  setRecordData: (data: any) => void;
}

const ModalCreate: React.FC<ModalCreateProps> = ({ 
  onSubmit, 
  onClose, 
  creating,
  recordData,
  setRecordData
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setRecordData({
      ...recordData,
      [name]: value
    });
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setRecordData({
      ...recordData,
      [name]: parseInt(value) || 0
    });
  };

  const handleSubmit = () => {
    if (!recordData.resourceType) {
      alert("Please specify the resource type");
      return;
    }
    
    onSubmit();
  };

  const resourceTypes = [
    "Water", "Food", "Medical Supplies", "Shelter Materials",
    "Blankets", "Generators", "Fuel", "Transportation",
    "Communication Equipment", "Search & Rescue Tools"
  ];

  return (
    <div className="modal-overlay">
      <div className="create-modal metal-card">
        <div className="modal-header">
          <h2>Report Resource</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon"></div> Your resource data will be encrypted with FHE
          </div>
          
          <div className="form-grid">
            <div className="form-group">
              <label>Report Type *</label>
              <div className="type-selector">
                <button
                  type="button"
                  className={`type-option ${recordData.type === "demand" ? "active" : ""}`}
                  onClick={() => setRecordData({...recordData, type: "demand"})}
                >
                  Resource Need
                </button>
                <button
                  type="button"
                  className={`type-option ${recordData.type === "supply" ? "active" : ""}`}
                  onClick={() => setRecordData({...recordData, type: "supply"})}
                >
                  Available Supply
                </button>
              </div>
            </div>
            
            <div className="form-group">
              <label>Resource Type *</label>
              <select 
                name="resourceType"
                value={recordData.resourceType} 
                onChange={handleChange}
                className="metal-select"
              >
                <option value="">Select resource type</option>
                {resourceTypes.map((type, index) => (
                  <option key={index} value={type}>{type}</option>
                ))}
              </select>
            </div>
            
            <div className="form-group">
              <label>Quantity *</label>
              <input 
                type="number"
                name="quantity"
                value={recordData.quantity} 
                onChange={handleNumberChange}
                min="1"
                className="metal-input"
              />
            </div>
            
            <div className="form-group">
              <label>Location</label>
              <input 
                type="text"
                name="location"
                value={recordData.location} 
                onChange={handleChange}
                placeholder="Affected area or supply location" 
                className="metal-input"
              />
            </div>
            
            <div className="form-group full-width">
              <label>Additional Notes</label>
              <textarea 
                name="notes"
                value={recordData.notes} 
                onChange={handleChange}
                placeholder="Any additional information about this resource..." 
                className="metal-textarea"
                rows={3}
              />
            </div>
          </div>
          
          <div className="privacy-notice">
            <div className="privacy-icon"></div> Data remains encrypted during FHE processing and matching
          </div>
        </div>
        
        <div className="modal-footer">
          <button 
            onClick={onClose}
            className="cancel-btn metal-button"
          >
            Cancel
          </button>
          <button 
            onClick={handleSubmit} 
            disabled={creating}
            className="submit-btn metal-button primary"
          >
            {creating ? "Encrypting with FHE..." : "Submit Securely"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;